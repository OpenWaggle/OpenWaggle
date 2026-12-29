import { Schema } from '@shared/schema'
import type {
  ChangeRequestFailure,
  ChangeRequestOutcome,
  ChangeRequestTarget,
} from '@shared/types/change-request-driver'
import { ACCOUNT_FAILURES, driverFailure } from '../change-request-driver-support'
import { type GithubSession, repoPath, repoVariables } from './github-driver-context'
import { pullRequestOf, pullRequestQuery, pullRequestReply } from './github-driver-reads'
import { IgnoredBody, nodesOf } from './github-driver-schemas'
import {
  CHECK_SUITES_SELECTION,
  CheckSuitesSchema,
  suitesCut,
  type WaitingWorkflowRun,
  waitingWorkflowRuns,
} from './github-driver-workflow-runs'

/*
 * Approve and run: a person approves the head's workflow runs that wait for a maintainer
 * (`POST /repos/{owner}/{repo}/actions/runs/{run_id}/approve`), one request per run. It reads the
 * head's waiting runs fresh and approves only while the head is the one the person saw, since an
 * approved run runs the code of whoever pushed it. Only a window calls it: the agent's tools have
 * no approval.
 */

const HeadSuitesReply = pullRequestReply(
  Schema.Struct({
    headRefOid: Schema.NullOr(Schema.String),
    commits: Schema.Struct({
      nodes: Schema.NullOr(
        Schema.Array(
          Schema.NullOr(
            Schema.Struct({
              commit: Schema.Struct({ oid: Schema.String, checkSuites: CheckSuitesSchema }),
            }),
          ),
        ),
      ),
    }),
  }),
)

const HEAD_MOVED =
  'New commits were pushed since you read this request, so no workflow run was approved. Look at them, then approve again.'
const NOTHING_WAITS = 'No workflow run of this head waits for approval any more.'
const SUITES_CUT =
  'This head has more check suites than OpenWaggle reads, so look on GitHub for any other run that waits.'

async function readWaitingRuns(session: GithubSession, target: ChangeRequestTarget) {
  const reply = await session.query({
    name: 'PullRequestWaitingRuns',
    query: pullRequestQuery(
      'PullRequestWaitingRuns',
      '$number: Int!',
      `headRefOid commits(last: 1) { nodes { commit { oid ${CHECK_SUITES_SELECTION} } } }`,
    ),
    variables: { ...repoVariables(target.repository), number: target.number },
    schema: HeadSuitesReply,
  })
  if (!reply.ok) return reply
  const pullRequest = pullRequestOf(session, target, reply.value)
  if (!pullRequest.ok) return pullRequest
  const commit = nodesOf(pullRequest.value.commits)[0]?.commit ?? null
  return {
    ok: true as const,
    headCommit: pullRequest.value.headRefOid,
    /** The commit the suites belong to, which a push can move apart from `headCommit`. */
    suitesCommit: commit?.oid ?? null,
    runs: waitingWorkflowRuns(commit?.checkSuites),
    cut: suitesCut(commit?.checkSuites),
  }
}

interface Refusal {
  readonly run: WaitingWorkflowRun
  readonly failure: ChangeRequestFailure
}

/** "CI", "CI and Lint", "CI, Docs and Lint". */
function namesOf(names: readonly string[]) {
  const last = names.at(-1) ?? ''
  const rest = names.slice(0, -1)
  return rest.length === 0 ? last : `${rest.join(', ')} and ${last}`
}

/** One sentence per reason, naming every run GitHub refused for it. */
function refusalSentences(refused: readonly Refusal[]) {
  const byReason = new Map<string, string[]>()
  for (const { run, failure } of refused) {
    byReason.set(failure.message, [...(byReason.get(failure.message) ?? []), run.name])
  }
  return [...byReason]
    .map(([message, names]) => `GitHub did not approve ${namesOf(names)}: ${message}`)
    .join(' ')
}

/** All refused is the first refusal; some refused is a value whose notice names them. */
function answerOf(runs: readonly WaitingWorkflowRun[], refused: readonly Refusal[]) {
  const [first] = refused
  if (first !== undefined && refused.length === runs.length) {
    return driverFailure(first.failure.code, refusalSentences(refused))
  }
  const notice =
    first === undefined
      ? undefined
      : `GitHub approved ${String(runs.length - refused.length)} of ${String(runs.length)} workflow runs. ${refusalSentences(refused)}`
  const outcome: ChangeRequestOutcome<null> = {
    ok: true,
    value: null,
    ...(notice === undefined ? {} : { notice }),
  }
  return outcome
}

/** A failure that stopped the approvals partway, naming the runs GitHub had approved before it. */
function stoppedAfter(failure: ChangeRequestFailure, approved: readonly string[]) {
  if (approved.length === 0) return failure
  const value: ChangeRequestFailure = {
    ...failure,
    message: `${failure.message} GitHub had already approved ${namesOf(approved)}.`,
  }
  return value
}

/** Past the suites read, a waiting run may be missed: the answer says to look on GitHub. */
function withCutNotice(outcome: ChangeRequestOutcome<null>, cut: boolean) {
  if (!cut || !outcome.ok) return outcome
  const value: ChangeRequestOutcome<null> = {
    ...outcome,
    notice: [outcome.notice, SUITES_CUT].filter((part) => part !== undefined).join(' '),
  }
  return value
}

export async function approveWorkflowRuns(
  session: GithubSession,
  target: ChangeRequestTarget,
  input: { readonly expectedHeadCommit: string },
) {
  const read = await readWaitingRuns(session, target)
  if (!read.ok) return read
  const pinned =
    read.headCommit === input.expectedHeadCommit && read.suitesCommit === input.expectedHeadCommit
  if (!pinned) return driverFailure('head-moved', HEAD_MOVED)
  if (read.runs.length === 0) {
    const outcome: ChangeRequestOutcome<null> = { ok: true, value: null, notice: NOTHING_WAITS }
    return withCutNotice(outcome, read.cut)
  }
  const refused: Refusal[] = []
  const approved: string[] = []
  for (const run of read.runs) {
    const reply = await session.rest({
      method: 'POST',
      path: `${repoPath(target.repository)}/actions/runs/${String(run.runId)}/approve`,
      schema: IgnoredBody,
    })
    if (!reply.ok && ACCOUNT_FAILURES.has(reply.code)) return stoppedAfter(reply, approved)
    if (reply.ok) approved.push(run.name)
    else refused.push({ run, failure: reply })
  }
  return withCutNotice(answerOf(read.runs, refused), read.cut)
}
