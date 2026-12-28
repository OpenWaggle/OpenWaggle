import type { ChangeRequestCheckStatus } from '@shared/types/change-request'
import type { ChangeRequestComment } from '@shared/types/change-request-conversation'
import type {
  ChangeRequestFailure,
  ChangeRequestOutcome,
  ChangeRequestTarget,
} from '@shared/types/change-request-driver'
import type { ChangeRequestCheck, ChangeRequestSummary } from '@shared/types/change-request-hosted'
import type { ChangeRequestWatchUntil } from '@shared/types/change-request-watch'
import { redactSourceControlText } from '../../../adapters/pi/source-control-tool-redaction'
import { prepareWatchWake } from '../watch-message'
import { readWatchedChangeRequest, type WatchReads } from '../watch-observation'
import { advanceWatch } from '../watch-progress'

/** The request a fake host holds, which a test changes between reads. */
export interface FakeRequest {
  state: ChangeRequestSummary['state']
  headCommit: string
  /**
   * Where the head branch points, when a push moved it and the host has not moved the request
   * yet; null when it points at `headCommit`.
   */
  branchCommit: string | null
  /** The head the checks read names, when it was read at another moment than the summary. */
  checksHeadCommit: string | null
  mergeability: ChangeRequestSummary['mergeability']
  updatedAt: string
  checks: {
    id: string
    name: string
    status: ChangeRequestCheckStatus
    required?: boolean
    waitingOn?: NonNullable<ChangeRequestCheck['waitingOn']>
  }[]
  comments: ChangeRequestComment[]
  threads: { path: string; line: number; comments: ChangeRequestComment[] }[]
  logs: Record<string, string>
  /** Why a check has no log, by check id, as the host says it. */
  logDetails: Record<string, string>
  /** Answered instead of the summary while set. */
  failure: ChangeRequestFailure | null
}

export const VIEWER = 'agent-bot'
export const REQUEST_URL = 'https://github.com/acme/app/pull/7'
export const REQUEST = {
  repository: { provider: 'github', host: 'github.com', owner: 'acme', repository: 'app' },
  number: 7,
} as const

export function fakeRequest(overrides: Partial<FakeRequest> = {}) {
  const request: FakeRequest = {
    state: 'open',
    headCommit: 'aaaaaaa1',
    branchCommit: null,
    checksHeadCommit: null,
    mergeability: 'mergeable',
    updatedAt: '2026-05-01T10:00:00Z',
    checks: [],
    comments: [],
    threads: [],
    logs: {},
    logDetails: {},
    failure: null,
    ...overrides,
  }
  return request
}

let commentClock = 0

/** A comment by `author`, each one later than the last. */
export function comment(author: string, body: string, extra: Partial<ChangeRequestComment> = {}) {
  commentClock += 1
  const value: ChangeRequestComment = {
    id: `c${commentClock}`,
    kind: 'comment',
    author: { login: author },
    body,
    createdAt: new Date(Date.UTC(2026, 4, 1, 11, 0, commentClock)).toISOString(),
    editedAt: null,
    url: `${REQUEST_URL}#c${commentClock}`,
    ...extra,
  }
  return value
}

function ok<T>(value: T, account?: string) {
  const outcome: ChangeRequestOutcome<T> = {
    ok: true,
    value,
    ...(account === undefined ? {} : { account }),
  }
  return outcome
}

/** Moves the request's update time, as a host does when anything on it changes. */
export function touch(request: FakeRequest) {
  const next = new Date(Date.parse(request.updatedAt) + 60_000)
  request.updatedAt = next.toISOString()
}

/**
 * A fake change-request service over `request`, which counts its calls, their priority and
 * whether they skipped the service's cache.
 */
export function fakeReads(request: FakeRequest) {
  const calls: { method: string; background: boolean; fresh: boolean }[] = []
  const note = (
    method: string,
    target: Pick<ChangeRequestTarget, 'background'>,
    options?: { readonly fresh?: boolean },
  ) => {
    calls.push({ method, background: target.background === true, fresh: options?.fresh === true })
  }
  const summary = () => {
    const value: ChangeRequestSummary = {
      title: 'Fix the build',
      url: REQUEST_URL,
      baseRef: 'main',
      headRef: 'fix',
      state: request.state,
      repository: REQUEST.repository,
      number: 7,
      headCommit: request.headCommit,
      author: VIEWER,
      reviewDecision: 'none',
      mergeability: request.mergeability,
      checksState: 'none',
      updatedAt: request.updatedAt,
    }
    return value
  }
  const reads: WatchReads = {
    summary: async (target, options) => {
      note('summary', target, options)
      return request.failure ?? ok(summary(), VIEWER)
    },
    detail: async (target, options) => {
      note('detail', target, options)
      throw new Error('The watch reads checks, not the detail, from a host that lists them.')
    },
    checks: async (target, options) => {
      note('checks', target, options)
      const headCommit = request.checksHeadCommit ?? request.headCommit
      return ok({
        headCommit,
        branchCommit: request.branchCommit ?? headCommit,
        state: 'none',
        checks: request.checks.map((check) => ({
          ...check,
          url: `https://ci.example/${check.id}`,
        })),
      })
    },
    activity: async (target) => {
      note('activity', target)
      return ok(
        {
          conversation: request.comments,
          reviewThreads: request.threads.map((thread, index) => ({
            id: `t${index}`,
            path: thread.path,
            line: thread.line,
            side: 'right' as const,
            resolved: false,
            outdated: false,
            comments: thread.comments,
          })),
          timeline: [],
          truncated: false,
        },
        VIEWER,
      )
    },
    checkLogs: async (target, input) => {
      note('checkLogs', target)
      return ok(
        input.checkIds.map((checkId) => ({
          checkId,
          name: checkId,
          url: null,
          log: request.logs[checkId] ?? null,
          truncated: false,
          detail: request.logDetails[checkId] ?? null,
        })),
      )
    },
    viewer: async (target) => {
      note('viewer', target)
      return ok({ login: VIEWER })
    },
    redact: redactSourceControlText,
  }
  return { reads, calls }
}

/** One watch driven through reads, its progress and its wakes, as the poller drives it. */
export function watchHarness(until: ChangeRequestWatchUntil, request: FakeRequest) {
  const { reads, calls } = fakeReads(request)
  let now = Date.UTC(2026, 4, 1, 12)
  const watch: {
    stateJson: string | null
    pendingJson: string | null
    ending: string | null
    failedReads: number
    commentOnlyWakes: number
    nextReadAt: number
    checksRunning: boolean
  } = {
    stateJson: null,
    pendingJson: null,
    ending: null,
    failedReads: 0,
    commentOnlyWakes: 0,
    nextReadAt: now,
    checksRunning: false,
  }
  /** Reads once and records the progress, as one poll does. */
  const poll = async () => {
    const result = await readWatchedChangeRequest(reads, REQUEST, [watch.stateJson])
    const progress = advanceWatch(
      {
        until,
        stateJson: watch.stateJson,
        pendingJson: watch.pendingJson,
        failedReads: watch.failedReads,
      },
      result,
      now,
    )
    Object.assign(watch, progress)
    return progress
  }
  /** The wake a delivery would send now; it clears the pending changes, as a started Run does. */
  const wake = () => {
    const prepared = prepareWatchWake({
      stateJson: watch.stateJson,
      pendingJson: watch.pendingJson,
      ending: watch.ending,
      commentOnlyWakes: watch.commentOnlyWakes,
      until,
      request: { url: REQUEST_URL, number: 7, title: 'Fix the build', provider: 'github' },
    })
    if (prepared) {
      watch.pendingJson = null
      watch.stateJson = prepared.stateJson
      watch.commentOnlyWakes = prepared.commentOnlyWakes
    }
    return prepared
  }
  const advance = (ms: number) => {
    now += ms
  }
  return { watch, poll, wake, advance, calls, now: () => now }
}
