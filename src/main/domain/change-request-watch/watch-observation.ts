import type { ChangeRequestCheckStatus } from '@shared/types/change-request'
import type { ChangeRequestActivity } from '@shared/types/change-request-conversation'
import type {
  ChangeRequestFailure,
  ChangeRequestOutcome,
  ChangeRequestRepositoryTarget,
  ChangeRequestTarget,
} from '@shared/types/change-request-driver'
import type {
  ChangeRequestCheck,
  ChangeRequestCheckLog,
  ChangeRequestChecks,
  ChangeRequestDetail,
  ChangeRequestSummary,
  ChangeRequestViewer,
} from '@shared/types/change-request-hosted'
import { everyWatchWaits, headMoving, readsFresh } from './watch-head-move'
import { decodeWatchState, type WatchState } from './watch-model'

/*
 * One read of a watched request (glossary: Change request watch): its summary, its checks, the
 * comments and reviews when the request changed since the last read, and the log tails of checks
 * that failed since a watch last reported them. Every Session watching the request is served by
 * the same read. The reads go out as background work (`background`), so a person's own reads
 * keep their place in the host's quota.
 *
 * A first read, and each read while a watch waits for the request to reach a push
 * (`watch-head-move.ts`), skips the service's cache: another reader may have cached the old head.
 */

type Outcome<T> = Promise<ChangeRequestOutcome<T>>

/** `fresh` skips an answer the service holds. */
interface WatchReadOptions {
  readonly fresh?: boolean
}

/** The change-request service's reads the watch uses. */
export interface WatchReads {
  readonly summary: (
    target: ChangeRequestTarget,
    options?: WatchReadOptions,
  ) => Outcome<ChangeRequestSummary>
  readonly detail: (
    target: ChangeRequestTarget,
    options?: WatchReadOptions,
  ) => Outcome<ChangeRequestDetail>
  readonly checks: (
    target: ChangeRequestTarget,
    options?: WatchReadOptions,
  ) => Outcome<ChangeRequestChecks>
  readonly activity: (target: ChangeRequestTarget) => Outcome<ChangeRequestActivity>
  readonly checkLogs: (
    target: ChangeRequestTarget,
    input: { readonly checkIds: readonly string[]; readonly tailLines: number },
  ) => Outcome<readonly ChangeRequestCheckLog[]>
  readonly viewer: (target: ChangeRequestRepositoryTarget) => Outcome<ChangeRequestViewer>
  /** Removes credentials from a CI log, as `pull_request_checks` does before the model reads it. */
  readonly redact: (text: string) => string
}

export interface WatchCheck {
  readonly id: string
  readonly name: string
  readonly status: ChangeRequestCheckStatus
  readonly url: string | null
  /** Null when the host did not say. */
  readonly required: boolean | null
  /** Set when the check waits on a person, not on a runner. */
  readonly waitingOn?: NonNullable<ChangeRequestCheck['waitingOn']>
}

export interface WatchComment {
  readonly id: string
  readonly kind: string
  readonly author: string | null
  readonly body: string
  readonly createdAt: string
  readonly path: string | null
  readonly line: number | null
  readonly url: string | null
  readonly verdict: string | null
}

export interface WatchLog {
  readonly log: string | null
  readonly truncated: boolean
  readonly detail: string | null
}

export interface WatchObservation {
  readonly state: ChangeRequestSummary['state']
  readonly headCommit: string | null
  readonly mergeability: ChangeRequestSummary['mergeability']
  readonly updatedAt: string | null
  /** Null when the checks were not read. */
  readonly checks: readonly WatchCheck[] | null
  readonly checksTruncated: boolean
  /**
   * The checks may not be `headCommit`'s: the head branch points elsewhere (a push the host has
   * not moved the request to yet), or the checks read named another head than the summary.
   */
  readonly headMoving: boolean
  /** Null when the conversation was not read, or the account the Session acts as is unknown. */
  readonly comments: readonly WatchComment[] | null
  readonly viewer: string | null
  /** Log tails of failed checks, by check id: two checks may share a name. */
  readonly logs: ReadonlyMap<string, WatchLog>
}

export type WatchReadResult =
  | { readonly kind: 'read'; readonly observation: WatchObservation }
  /** `retryAt` is set when the host's rate limit stopped the read: it waits, and counts no failure. */
  | { readonly kind: 'failed'; readonly message: string; readonly retryAt: number | null }

/** How many of a failed check's last log lines are read. */
export const WATCH_LOG_TAIL_LINES = 60

const FAILED_STATUSES: ReadonlySet<ChangeRequestCheckStatus> = new Set(['failed', 'cancelled'])

function failed(failure: ChangeRequestFailure) {
  const result: WatchReadResult = {
    kind: 'failed',
    message: failure.message,
    retryAt: failure.code === 'rate-limited' ? (failure.retryAt ?? null) : null,
  }
  return result
}

/**
 * The checks of the request's head, from the checks read or, without one, from its detail, with
 * the head that read named and the commit the head branch points at, when the host says.
 */
async function readChecks(reads: WatchReads, target: ChangeRequestTarget, fresh: boolean) {
  const options = { fresh }
  const checks = await reads.checks(target, options)
  if (checks.ok) {
    return {
      ok: true as const,
      fromChecks: true,
      headCommit: checks.value.headCommit,
      branchCommit: checks.value.branchCommit ?? null,
      truncated: checks.value.truncated === true,
      checks: checks.value.checks.map((check) => {
        const value: WatchCheck = {
          id: check.id,
          name: check.name,
          status: check.status,
          url: check.url,
          required: check.required ?? null,
          ...(check.waitingOn === undefined ? {} : { waitingOn: check.waitingOn }),
        }
        return value
      }),
    }
  }
  if (checks.code !== 'unsupported') return checks
  const detail = await reads.detail(target, options)
  if (!detail.ok) return detail
  return {
    ok: true as const,
    fromChecks: false,
    headCommit: detail.value.headCommit,
    branchCommit: null,
    truncated: false,
    checks: detail.value.checks.map((check) => {
      const value: WatchCheck = {
        id: check.name,
        name: check.name,
        status: check.status,
        url: check.url,
        required: null,
      }
      return value
    }),
  }
}

function commentsOf(activity: ChangeRequestActivity) {
  const comments: WatchComment[] = []
  for (const comment of activity.conversation) {
    comments.push({
      id: comment.id,
      kind: comment.kind,
      author: comment.author?.login ?? null,
      body: comment.body,
      createdAt: comment.createdAt,
      path: null,
      line: null,
      url: comment.url,
      verdict: comment.reviewVerdict ?? null,
    })
  }
  for (const thread of activity.reviewThreads) {
    for (const comment of thread.comments) {
      comments.push({
        id: comment.id,
        kind: comment.kind,
        author: comment.author?.login ?? null,
        body: comment.body,
        createdAt: comment.createdAt,
        path: thread.path,
        line: thread.line,
        url: comment.url,
        verdict: comment.reviewVerdict ?? null,
      })
    }
  }
  return comments
}

/** The account the Session acts as: what the driver said it read as, or the viewer. */
async function viewerOf(
  reads: WatchReads,
  target: ChangeRequestTarget,
  answered: string | undefined,
) {
  if (answered !== undefined) return answered
  const viewer = await reads.viewer({ repository: target.repository, background: true })
  return viewer.ok ? viewer.value.login : null
}

/** Whether some watch has not reported this failed check on this head yet. */
function unreported(states: readonly (WatchState | null)[], headCommit: string | null) {
  return (name: string) =>
    states.some(
      (state) =>
        state === null || state.headCommit !== headCommit || !state.reportedFailures.includes(name),
    )
}

async function readLogs(
  reads: WatchReads,
  target: ChangeRequestTarget,
  checks: readonly WatchCheck[],
) {
  const logs = new Map<string, WatchLog>()
  if (checks.length === 0) return logs
  const answer = await reads.checkLogs(target, {
    checkIds: checks.map((check) => check.id),
    tailLines: WATCH_LOG_TAIL_LINES,
  })
  const byId = new Map(answer.ok ? answer.value.map((entry) => [entry.checkId, entry]) : [])
  for (const check of checks) {
    const log = byId.get(check.id)
    const text = log?.log ?? null
    const detail = log?.detail ?? (answer.ok ? null : answer.message)
    logs.set(check.id, {
      log: text === null ? null : reads.redact(text),
      truncated: log?.truncated ?? false,
      detail: detail === null ? null : reads.redact(detail),
    })
  }
  return logs
}

/** Whether any watch must read the conversation: the request changed since it last did. */
function conversationNeeded(states: readonly (WatchState | null)[], updatedAt: string | null) {
  return (
    updatedAt === null || states.some((state) => state === null || state.updatedAt !== updatedAt)
  )
}

/** Reads the request once for every watch of it, whose stored states are `stateJsons`. */
export async function readWatchedChangeRequest(
  reads: WatchReads,
  request: Pick<ChangeRequestTarget, 'repository' | 'number'>,
  stateJsons: readonly (string | null)[],
) {
  const target: ChangeRequestTarget = { ...request, background: true }
  const states = stateJsons.map(decodeWatchState)
  const fresh = readsFresh(states)
  const summary = await reads.summary(target, { fresh })
  if (!summary.ok) return failed(summary)
  const value = summary.value
  const open = value.state === 'open' || value.state === 'draft'
  let checks: readonly WatchCheck[] | null = null
  let checksTruncated = false
  let moving = false
  let logs: ReadonlyMap<string, WatchLog> = new Map()
  if (open) {
    const read = await readChecks(reads, target, fresh)
    if (!read.ok) return failed(read)
    checks = read.checks
    checksTruncated = read.truncated
    moving = headMoving(value.headCommit, read)
    const failing = read.checks.filter(
      (check) =>
        FAILED_STATUSES.has(check.status) && unreported(states, value.headCommit)(check.name),
    )
    if (read.fromChecks && !everyWatchWaits(states, moving)) {
      logs = await readLogs(reads, target, failing)
    }
  }
  let comments: readonly WatchComment[] | null = null
  let viewer: string | null = null
  if (open && conversationNeeded(states, value.updatedAt)) {
    const activity = await reads.activity(target)
    if (!activity.ok && activity.code !== 'unsupported') return failed(activity)
    if (activity.ok) {
      viewer = await viewerOf(reads, target, activity.account ?? summary.account)
      comments = viewer === null ? null : commentsOf(activity.value)
    }
  }
  const observation: WatchObservation = {
    state: value.state,
    headCommit: value.headCommit,
    mergeability: value.mergeability,
    updatedAt: value.updatedAt,
    checks,
    checksTruncated,
    headMoving: moving,
    comments,
    viewer,
    logs,
  }
  const result: WatchReadResult = { kind: 'read', observation }
  return result
}
