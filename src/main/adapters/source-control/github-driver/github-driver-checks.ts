import { Schema, type SchemaType } from '@shared/schema'
import type { ChangeRequestOutcome, ChangeRequestTarget } from '@shared/types/change-request-driver'
import type {
  ChangeRequestCheckLog,
  ChangeRequestChecks,
} from '@shared/types/change-request-hosted'
import type { ChangeRequestCheckLogInput } from '../../../ports/change-request-driver'
import {
  CheckContextSchema,
  checkContextSelection,
  type GithubCheck,
  toGithubChecks,
} from './github-driver-check-contexts'
import { type GithubSession, ok, repoPath, repoVariables } from './github-driver-context'
import { driverFailure } from '../change-request-driver-support'
import { ACCOUNT_FAILURES } from '../change-request-driver-support'
import { checksStateOfRollup } from './github-driver-pull-request'
import { pullRequestOf, pullRequestQuery, pullRequestReply } from './github-driver-reads'
import { nodesOf, PAGE_INFO, PageInfoSchema } from './github-driver-schemas'
import {
  checkSuitesSelection,
  WAITING_RUN_NOTE,
  CheckSuitesSchema,
  PAST_READ_SUITES,
  suitesCut,
  waitingRunChecks,
  withWaitingRuns,
  workflowAuthorOf,
} from './github-driver-workflow-runs'

/*
 * The head commit's checks, and the logs of the ones GitHub Actions ran. A check is named by an
 * id from `github-driver-check-contexts.ts`, so logs and re-runs read the list again to find it.
 */

const CHECKS_PAGE = 100
const MAX_CHECK_PAGES = 5
const MAX_LOGS = 10
/** Bytes read from the end of a log before cutting it to the asked lines. */
const LOG_TAIL_BYTES = 512 * 1024

const ChecksPullRequestSchema = Schema.Struct({
  headRefOid: Schema.NullOr(Schema.String),
  isCrossRepository: Schema.optionalKey(Schema.Boolean),
  headRepositoryOwner: Schema.optionalKey(Schema.NullOr(Schema.Struct({ login: Schema.String }))),
  author: Schema.optionalKey(Schema.NullOr(Schema.Struct({ login: Schema.String }))),
  headRef: Schema.optionalKey(
    Schema.NullOr(Schema.Struct({ target: Schema.NullOr(Schema.Struct({ oid: Schema.String })) })),
  ),
  commits: Schema.Struct({
    nodes: Schema.NullOr(
      Schema.Array(
        Schema.NullOr(
          Schema.Struct({
            commit: Schema.Struct({
              checkSuites: CheckSuitesSchema,
              statusCheckRollup: Schema.NullOr(
                Schema.Struct({
                  state: Schema.String,
                  contexts: Schema.Struct({
                    pageInfo: PageInfoSchema,
                    nodes: Schema.NullOr(Schema.Array(Schema.NullOr(CheckContextSchema))),
                  }),
                }),
              ),
            }),
          }),
        ),
      ),
    ),
  }),
})

const ChecksReply = pullRequestReply(ChecksPullRequestSchema)

type ChecksPullRequest = SchemaType<typeof ChecksPullRequestSchema>

/** The head's check suites come with the first page only (`$suites`). */
function checksSelection(cloud: boolean) {
  return `headRefOid headRef { target { oid } } isCrossRepository headRepositoryOwner { login }
  author { login } commits(last: 1) { nodes { commit {
    ${checkSuitesSelection(' @include(if: $suites)')}
    statusCheckRollup { state
      contexts(first: ${CHECKS_PAGE}, after: $after) { ${PAGE_INFO} nodes { ${checkContextSelection(cloud)} } }
    }
  } } }`
}

export interface GithubChecksRead {
  readonly headCommit: string | null
  /** The commit the head branch points at, which a push moves before GitHub moves the request. */
  readonly branchCommit: string | null
  readonly rollupState: string | null
  readonly checks: readonly GithubCheck[]
  /** The rollup holds more contexts than `MAX_CHECK_PAGES` pages read. */
  readonly truncated: boolean
  /** The head has more check suites than were read, so a waiting run may be missing. */
  readonly suitesCut: boolean
}

function readChecksPage(session: GithubSession, target: ChangeRequestTarget, after: string | null) {
  return session.query({
    name: 'PullRequestChecks',
    query: pullRequestQuery(
      'PullRequestChecks',
      '$number: Int!, $after: String, $suites: Boolean!',
      checksSelection(session.cloud),
    ),
    variables: {
      ...repoVariables(target.repository),
      number: target.number,
      after,
      suites: after === null,
    },
    schema: ChecksReply,
  })
}

/** The head's waiting runs, and whether its suites were cut, from the first page's suites. */
function waitingOfFirstPage(pullRequest: ChecksPullRequest) {
  const suites = nodesOf(pullRequest.commits)[0]?.commit.checkSuites
  return {
    checks: waitingRunChecks(suites, workflowAuthorOf(pullRequest)),
    cut: suitesCut(suites),
  }
}

/** Every check of the head commit, up to `MAX_CHECK_PAGES` pages of the rollup, then its waiting runs. */
export async function readGithubChecks(session: GithubSession, target: ChangeRequestTarget) {
  const checks: GithubCheck[] = []
  let waiting: ReturnType<typeof waitingOfFirstPage> = { checks: [], cut: false }
  let after: string | null = null
  let headCommit: string | null = null
  let branchCommit: string | null = null
  let rollupState: string | null = null
  let truncated = false
  for (let page = 0; page < MAX_CHECK_PAGES; page++) {
    const reply = await readChecksPage(session, target, after)
    if (!reply.ok) return reply
    const pullRequest = pullRequestOf(session, target, reply.value)
    if (!pullRequest.ok) return pullRequest
    headCommit = pullRequest.value.headRefOid
    branchCommit = pullRequest.value.headRef?.target?.oid ?? null
    // Only the first page asks for the suites (`$suites`).
    if (page === 0) waiting = waitingOfFirstPage(pullRequest.value)
    const rollup = nodesOf(pullRequest.value.commits)[0]?.commit.statusCheckRollup ?? null
    if (rollup === null) break
    rollupState = rollup.state
    checks.push(...toGithubChecks(nodesOf(rollup.contexts)))
    truncated = rollup.contexts.pageInfo.hasNextPage
    if (!truncated) break
    after = rollup.contexts.pageInfo.endCursor
  }
  checks.push(...waiting.checks)
  const read: GithubChecksRead = {
    headCommit,
    branchCommit,
    rollupState,
    checks,
    truncated,
    suitesCut: waiting.cut,
  }
  return ok(read)
}

export async function readChecks(session: GithubSession, target: ChangeRequestTarget) {
  const read = await readGithubChecks(session, target)
  if (!read.ok) return read
  const checks = read.value.checks.map((entry) => entry.check)
  const value: ChangeRequestChecks = {
    headCommit: read.value.headCommit,
    branchCommit: read.value.branchCommit,
    state: withWaitingRuns(checksStateOfRollup(read.value.rollupState), checks),
    checks,
    truncated: read.value.truncated || read.value.suitesCut,
  }
  return ok(value)
}

/** The selected checks, in the order asked, or a failure naming an id the list lacks. */
export function selectChecks(read: GithubChecksRead, checkIds: readonly string[]) {
  const byId = new Map(read.checks.map((entry) => [entry.check.id, entry]))
  const selected: GithubCheck[] = []
  for (const id of checkIds) {
    const entry = byId.get(id)
    if (entry === undefined) {
      const past = [
        ...(read.truncated
          ? [`past the first ${String(MAX_CHECK_PAGES * CHECKS_PAGE)} checks OpenWaggle reads`]
          : []),
        ...(read.suitesCut ? [PAST_READ_SUITES] : []),
      ]
        .map((place) => `, or it is ${place}`)
        .join('')
      return driverFailure(
        'not-found',
        `The head commit has no check ${id}${past}. Read the checks again.`,
      )
    }
    selected.push(entry)
  }
  return ok(selected)
}

/** The last `lines` lines of `text`, and whether anything was cut. */
function tailLines(text: string, lines: number, cut: boolean) {
  const all = text.replace(/\r\n/gu, '\n').split('\n')
  if (all.at(-1) === '') all.pop()
  // A tail read from the middle of the log starts with a partial line.
  const whole = cut ? all.slice(1) : all
  const kept = whole.slice(-Math.max(1, lines))
  return { log: kept.join('\n'), truncated: cut || kept.length < whole.length }
}

async function readLog(
  session: GithubSession,
  target: ChangeRequestTarget,
  entry: GithubCheck,
  lines: number,
) {
  const base = { checkId: entry.check.id, name: entry.check.name, url: entry.check.url }
  const none = (detail: string) => {
    const log: ChangeRequestCheckLog = { ...base, log: null, truncated: false, detail }
    return ok(log)
  }
  if (entry.kind === 'status') {
    return none('A commit status keeps no log on GitHub; open its page for details.')
  }
  if (entry.kind === 'workflow-run') return none(WAITING_RUN_NOTE)
  if (!entry.actions || entry.checkRunId === null) {
    return none('This check did not run on GitHub Actions; open its page for its output.')
  }
  const reply = await session.restText({
    path: `${repoPath(target.repository)}/actions/jobs/${entry.checkRunId}/logs`,
    maxBytes: LOG_TAIL_BYTES,
    tail: true,
  })
  if (!reply.ok && ACCOUNT_FAILURES.has(reply.code)) return reply
  if (!reply.ok) {
    return reply.code === 'not-found'
      ? none('GitHub keeps no log for this job: it has not started, or its log expired.')
      : none(reply.message)
  }
  const tail = tailLines(reply.value.text, lines, reply.value.truncated)
  const log: ChangeRequestCheckLog = { ...base, ...tail, detail: null }
  return ok(log)
}

/**
 * The tail of each selected check's log. A check without a log answers why in its `detail`
 * rather than failing the call; a signed-out or rate-limited account fails it.
 */
export async function readCheckLogs(
  session: GithubSession,
  target: ChangeRequestTarget,
  input: ChangeRequestCheckLogInput,
) {
  if (input.checkIds.length > MAX_LOGS) {
    return driverFailure('invalid-target', `Ask for at most ${MAX_LOGS} check logs at once.`)
  }
  const read = await readGithubChecks(session, target)
  if (!read.ok) return read
  const selected = selectChecks(read.value, input.checkIds)
  if (!selected.ok) return selected
  const logs: ChangeRequestCheckLog[] = []
  for (const entry of selected.value) {
    const log = await readLog(session, target, entry, input.tailLines)
    if (!log.ok) return log
    logs.push(log.value)
  }
  const outcome: ChangeRequestOutcome<readonly ChangeRequestCheckLog[]> = ok(logs)
  return outcome
}
