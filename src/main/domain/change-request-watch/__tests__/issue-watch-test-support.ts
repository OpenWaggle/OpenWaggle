import type {
  ChangeRequestFailure,
  ChangeRequestOutcome,
} from '@shared/types/change-request-driver'
import type {
  IssueComment,
  IssueDetail,
  IssueOutcome,
  IssueState,
  IssueStateReason,
} from '@shared/types/issue-tracker'
import { redactSourceControlText } from '../../../adapters/pi/source-control-tool-redaction'
import { prepareIssueWatchWake } from '../issue-watch-message'
import { type IssueWatchReads, readWatchedIssue } from '../issue-watch-observation'
import { advanceIssueWatch } from '../issue-watch-progress'

/** The issue a fake tracker holds, which a test changes between reads. */
export interface FakeIssue {
  state: IssueState
  stateReason: IssueStateReason
  labels: string[]
  assignees: string[]
  updatedAt: string
  comments: IssueComment[]
  /** Answered instead of the detail while set. */
  failure: ChangeRequestFailure | null
}

export const ISSUE_VIEWER = 'agent-bot'
export const ISSUE_URL = 'https://gitlab.example.test/acme/widgets/-/issues/7'
export const ISSUE = {
  repository: {
    provider: 'gitlab',
    host: 'gitlab.example.test',
    owner: 'acme',
    repository: 'widgets',
  },
  number: 7,
} as const

export function fakeIssue(overrides: Partial<FakeIssue> = {}) {
  const issue: FakeIssue = {
    state: 'open',
    stateReason: null,
    labels: [],
    assignees: [],
    updatedAt: '2026-05-01T10:00:00Z',
    comments: [],
    failure: null,
    ...overrides,
  }
  return issue
}

let commentClock = 0

/** A comment by `author`, each one later than the last. */
export function issueComment(author: string, body: string, extra: Partial<IssueComment> = {}) {
  commentClock += 1
  const createdAt = new Date(Date.UTC(2026, 4, 1, 11, 0, commentClock)).toISOString()
  const value: IssueComment = {
    id: `n${commentClock}`,
    author: { login: author, name: null, avatarUrl: null },
    body,
    createdAt,
    updatedAt: createdAt,
    url: `${ISSUE_URL}#note_${commentClock}`,
    reactions: [],
    viewerCanUpdate: false,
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

/** Moves the issue's update time, as a host does when anything on it changes. */
export function touchIssue(issue: FakeIssue) {
  issue.updatedAt = new Date(Date.parse(issue.updatedAt) + 60_000).toISOString()
}

/** A fake issue tracker service over `issue`, which counts its calls and pages its comments. */
export function fakeIssueReads(issue: FakeIssue, options: { readonly pageSize?: number } = {}) {
  const pageSize = options.pageSize ?? 50
  const calls: { method: string; background: boolean; cursor?: string | null }[] = []
  const detail = () => ({
    tracker: 'gitlab',
    host: ISSUE.repository.host,
    repository: 'acme/widgets',
    number: 7,
    url: ISSUE_URL,
    title: 'Widgets jam',
    state: issue.state,
    stateReason: issue.stateReason,
    author: null,
    assignees: issue.assignees.map((login) => ({ login, name: null, avatarUrl: null })),
    labels: issue.labels.map((name) => ({ name, color: null, description: null })),
    commentCount: issue.comments.length,
    createdAt: '2026-04-01T10:00:00Z',
    updatedAt: issue.updatedAt,
    closedAt: null,
    body: 'The widgets jam.',
    reactions: [],
    locked: false,
  })
  const reads: IssueWatchReads = {
    detail: async (target) => {
      calls.push({ method: 'detail', background: target.background === true })
      if (issue.failure !== null) return issue.failure
      return ok(detail(), ISSUE_VIEWER) satisfies IssueOutcome<IssueDetail>
    },
    comments: async (target, cursor) => {
      calls.push({ method: 'comments', background: target.background === true, cursor })
      const start = cursor === null ? 0 : Number(cursor)
      const items = issue.comments.slice(start, start + pageSize)
      const end = start + items.length
      return ok(
        {
          items,
          nextCursor: end < issue.comments.length ? String(end) : null,
          totalCount: issue.comments.length,
        },
        ISSUE_VIEWER,
      )
    },
    viewer: async (target) => {
      calls.push({ method: 'viewer', background: target.background === true })
      return ok({ login: ISSUE_VIEWER })
    },
    redact: redactSourceControlText,
  }
  return { reads, calls }
}

/** One issue watch driven through reads, its progress and its wakes, as the poller drives it. */
export function issueWatchHarness(issue: FakeIssue, options: { readonly pageSize?: number } = {}) {
  const { reads, calls } = fakeIssueReads(issue, options)
  let now = Date.UTC(2026, 4, 1, 12)
  const watch: {
    stateJson: string | null
    pendingJson: string | null
    ending: string | null
    failedReads: number
    commentOnlyWakes: number
    nextReadAt: number
  } = {
    stateJson: null,
    pendingJson: null,
    ending: null,
    failedReads: 0,
    commentOnlyWakes: 0,
    nextReadAt: now,
  }
  /** Reads once and records the progress, as one poll does. */
  const poll = async () => {
    const result = await readWatchedIssue(reads, ISSUE, [watch.stateJson])
    const progress = advanceIssueWatch(
      {
        until: 'closed',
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
    const prepared = prepareIssueWatchWake({
      stateJson: watch.stateJson,
      pendingJson: watch.pendingJson,
      ending: watch.ending,
      commentOnlyWakes: watch.commentOnlyWakes,
      until: 'closed',
      request: { url: ISSUE_URL, number: 7, title: 'Widgets jam', provider: 'gitlab' },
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
