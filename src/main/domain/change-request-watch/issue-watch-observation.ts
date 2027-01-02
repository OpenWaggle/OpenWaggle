import type {
  ChangeRequestOutcome,
  ChangeRequestRepositoryTarget,
  ChangeRequestTarget,
} from '@shared/types/change-request-driver'
import type { ChangeRequestViewer } from '@shared/types/change-request-hosted'
import type {
  IssueCommentsPage,
  IssueDetail,
  IssueFailure,
  IssueOutcome,
  IssueTarget,
} from '@shared/types/issue-tracker'
import { decodeIssueWatchState, type IssueWatchState } from './issue-watch-model'
import type { WatchComment, WatchReadResult } from './watch-observation'

/*
 * One read of a watched issue (glossary: Change request watch, extended to issues): its detail
 * (state, labels, assignees, update time), and its comments when the issue changed since a watch
 * last read them. Every Session watching the issue is served by the same read. The reads go out as
 * background work, so a person's own reads keep their place in the host's quota.
 */

/** The issue tracker service's reads the watch uses, and the viewer of the change-request service. */
export interface IssueWatchReads {
  readonly detail: (target: IssueTarget) => Promise<IssueOutcome<IssueDetail>>
  readonly comments: (
    target: IssueTarget,
    cursor: string | null,
  ) => Promise<IssueOutcome<IssueCommentsPage>>
  readonly viewer: (
    target: ChangeRequestRepositoryTarget,
  ) => Promise<ChangeRequestOutcome<ChangeRequestViewer>>
  /** Removes credentials from text the message quotes, as the request watch does for logs. */
  readonly redact: (text: string) => string
}

export interface IssueWatchObservation {
  readonly state: IssueDetail['state']
  readonly stateReason: IssueDetail['stateReason']
  readonly labels: readonly string[]
  readonly assignees: readonly string[]
  readonly updatedAt: string
  /** Null when the conversation was not read, or the account the Session acts as is unknown. */
  readonly comments: readonly WatchComment[] | null
  readonly viewer: string | null
}

export type IssueWatchReadResult =
  | { readonly kind: 'read'; readonly observation: IssueWatchObservation }
  | Extract<WatchReadResult, { readonly kind: 'failed' }>

/** Pages of comments one read takes at most: 10 pages of 50 on GitHub. */
export const WATCH_MAX_COMMENT_PAGES = 10

function failed(failure: IssueFailure) {
  const result: IssueWatchReadResult = {
    kind: 'failed',
    message: failure.message,
    retryAt: failure.code === 'rate-limited' ? (failure.retryAt ?? null) : null,
  }
  return result
}

/** Whether some watch must read the conversation: the issue changed since it last did. */
function conversationNeeded(states: readonly (IssueWatchState | null)[], updatedAt: string) {
  return states.some((state) => state === null || state.updatedAt !== updatedAt)
}

/** The issue's comments, oldest first, as many pages as `WATCH_MAX_COMMENT_PAGES` allows. */
async function readComments(reads: IssueWatchReads, target: IssueTarget) {
  const comments: WatchComment[] = []
  let account: string | undefined
  let cursor: string | null = null
  for (let page = 0; page < WATCH_MAX_COMMENT_PAGES; page += 1) {
    const answer = await reads.comments(target, cursor)
    if (!answer.ok) {
      return answer.code === 'unsupported' ? { ok: true as const, comments, account } : answer
    }
    account ??= answer.account
    for (const comment of answer.value.items) {
      comments.push({
        id: comment.id,
        kind: 'comment',
        author: comment.author?.login ?? null,
        body: reads.redact(comment.body),
        createdAt: comment.createdAt,
        path: null,
        line: null,
        url: comment.url,
        verdict: null,
      })
    }
    cursor = answer.value.nextCursor
    if (cursor === null) break
  }
  return { ok: true as const, comments, account }
}

/** The account the Session acts as: what the driver said it read as, or the viewer. */
async function viewerOf(
  reads: IssueWatchReads,
  repository: ChangeRequestTarget['repository'],
  answered: string | undefined,
) {
  if (answered !== undefined) return answered
  const viewer = await reads.viewer({ repository, background: true })
  return viewer.ok ? viewer.value.login : null
}

/** Reads the issue once for every watch of it, whose stored states are `stateJsons`. */
export async function readWatchedIssue(
  reads: IssueWatchReads,
  request: Pick<ChangeRequestTarget, 'repository' | 'number'>,
  stateJsons: readonly (string | null)[],
) {
  const { repository } = request
  const target: IssueTarget = {
    tracker: repository.provider,
    host: repository.host,
    owner: repository.owner,
    repository: repository.repository,
    number: request.number,
    background: true,
  }
  const states = stateJsons.map(decodeIssueWatchState)
  const detail = await reads.detail(target)
  if (!detail.ok) return failed(detail)
  const { value } = detail
  let comments: readonly WatchComment[] | null = null
  let viewer: string | null = null
  if (conversationNeeded(states, value.updatedAt)) {
    const read = await readComments(reads, target)
    if (!read.ok) return failed(read)
    viewer = await viewerOf(reads, repository, read.account ?? detail.account)
    comments = viewer === null ? null : read.comments
  }
  const observation: IssueWatchObservation = {
    state: value.state,
    stateReason: value.stateReason,
    labels: value.labels.map((label) => label.name),
    assignees: value.assignees.map((assignee) => assignee.login),
    updatedAt: value.updatedAt,
    comments,
    viewer,
  }
  const result: IssueWatchReadResult = { kind: 'read', observation }
  return result
}
