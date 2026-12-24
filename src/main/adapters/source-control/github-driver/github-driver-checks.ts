import { Schema } from '@shared/schema'
import type {
  ChangeRequestFailure,
  ChangeRequestOutcome,
  ChangeRequestTarget,
} from '@shared/types/change-request-driver'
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
import { driverFailure } from './github-driver-failure'
import { checksStateOfRollup } from './github-driver-pull-request'
import { pullRequestOf, pullRequestQuery, pullRequestReply } from './github-driver-reads'
import { nodesOf, PAGE_INFO, PageInfoSchema } from './github-driver-schemas'

/*
 * The head commit's checks, and the logs of the ones GitHub Actions ran. A check is named by an
 * id from `github-driver-check-contexts.ts`, so logs and re-runs read the list again to find it.
 */

const CHECKS_PAGE = 100
const MAX_CHECK_PAGES = 5
const MAX_LOGS = 10
/** Bytes read from the end of a log before cutting it to the asked lines. */
const LOG_TAIL_BYTES = 512 * 1024

const ChecksReply = pullRequestReply(
  Schema.Struct({
    headRefOid: Schema.NullOr(Schema.String),
    headRef: Schema.optionalKey(
      Schema.NullOr(
        Schema.Struct({ target: Schema.NullOr(Schema.Struct({ oid: Schema.String })) }),
      ),
    ),
    commits: Schema.Struct({
      nodes: Schema.NullOr(
        Schema.Array(
          Schema.NullOr(
            Schema.Struct({
              commit: Schema.Struct({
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
  }),
)

function checksSelection(cloud: boolean) {
  return `headRefOid headRef { target { oid } } commits(last: 1) { nodes { commit { statusCheckRollup { state
    contexts(first: ${CHECKS_PAGE}, after: $after) { ${PAGE_INFO} nodes { ${checkContextSelection(cloud)} } }
  } } } }`
}

export interface GithubChecksRead {
  readonly headCommit: string | null
  /** The commit the head branch points at, which a push moves before GitHub moves the request. */
  readonly branchCommit: string | null
  readonly rollupState: string | null
  readonly checks: readonly GithubCheck[]
  /** The rollup holds more contexts than `MAX_CHECK_PAGES` pages read. */
  readonly truncated: boolean
}

function readChecksPage(session: GithubSession, target: ChangeRequestTarget, after: string | null) {
  return session.query({
    name: 'PullRequestChecks',
    query: pullRequestQuery(
      'PullRequestChecks',
      '$number: Int!, $after: String',
      checksSelection(session.cloud),
    ),
    variables: { ...repoVariables(target.repository), number: target.number, after },
    schema: ChecksReply,
  })
}

/** Every check of the head commit, up to `MAX_CHECK_PAGES` pages of the rollup. */
export async function readGithubChecks(session: GithubSession, target: ChangeRequestTarget) {
  const checks: GithubCheck[] = []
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
    const rollup = nodesOf(pullRequest.value.commits)[0]?.commit.statusCheckRollup ?? null
    if (rollup === null) break
    rollupState = rollup.state
    checks.push(...toGithubChecks(nodesOf(rollup.contexts)))
    truncated = rollup.contexts.pageInfo.hasNextPage
    if (!truncated) break
    after = rollup.contexts.pageInfo.endCursor
  }
  const read: GithubChecksRead = { headCommit, branchCommit, rollupState, checks, truncated }
  return ok(read)
}

export async function readChecks(session: GithubSession, target: ChangeRequestTarget) {
  const read = await readGithubChecks(session, target)
  if (!read.ok) return read
  const value: ChangeRequestChecks = {
    headCommit: read.value.headCommit,
    branchCommit: read.value.branchCommit,
    state: checksStateOfRollup(read.value.rollupState),
    checks: read.value.checks.map((entry) => entry.check),
    truncated: read.value.truncated,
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
      const past = read.truncated
        ? `, or it is past the first ${MAX_CHECK_PAGES * CHECKS_PAGE} checks OpenWaggle reads`
        : ''
      return driverFailure(
        'not-found',
        `The head commit has no check ${id}${past}. Read the checks again.`,
      )
    }
    selected.push(entry)
  }
  return ok(selected)
}

/** Failures that concern the account, not one check: they fail the whole call. */
export const ACCOUNT_FAILURES: ReadonlySet<ChangeRequestFailure['code']> = new Set([
  'not-authenticated',
  'rate-limited',
  'cancelled',
])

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
