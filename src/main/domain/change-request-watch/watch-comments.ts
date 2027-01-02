import { isBotNotice } from './watch-bot-notices'
import type { CommentChange } from './watch-model'
import type { WatchComment } from './watch-observation'
import { oneLineOrNull, oneLineUrl } from './watch-text'

/*
 * Which comments and reviews a watch reports (glossary: Change request watch): those by anyone but
 * the account the Session acts as, written since the watch last read them, that say something
 * and are not a bot's notice that asks for nothing (`watch-bot-notices.ts`).
 */

/** What a watch remembers of the comments it has read: a request's and an issue's both do. */
export interface CommentCursor {
  readonly commentsRead: boolean
  /** The newest comment time seen, and the ids seen at exactly that time. */
  readonly commentsAfter: string | null
  readonly commentIdsAtCursor: readonly string[]
  readonly updatedAt: string | null
}

/** The most comment ids remembered at the newest comment time. */
const MAX_IDS_AT_CURSOR = 50

/** A review's own entry counts when it says something: a verdict, or a body. */
function speaks(comment: WatchComment) {
  if (comment.verdict === 'pending') return false
  if (comment.kind !== 'review') return true
  return (
    comment.body.trim() !== '' ||
    comment.verdict === 'approve' ||
    comment.verdict === 'request-changes'
  )
}

export function commentFindings(
  comments: readonly WatchComment[],
  viewer: string,
  state: CommentCursor | null,
) {
  const after = state?.commentsAfter ?? null
  const seen = new Set(state?.commentIdsAtCursor ?? [])
  const isNew = (comment: WatchComment) =>
    after === null ||
    comment.createdAt > after ||
    (comment.createdAt === after && !seen.has(comment.id))
  const sorted = [...comments].sort((left, right) => left.createdAt.localeCompare(right.createdAt))
  const self = viewer.toLowerCase()
  const changes: CommentChange[] =
    state === null || !state.commentsRead
      ? []
      : sorted
          .filter((comment) => isNew(comment) && comment.author?.toLowerCase() !== self)
          .filter((comment) => speaks(comment) && !isBotNotice(comment))
          .map((comment) => ({
            kind: 'comment',
            id: comment.id,
            commentKind: comment.kind,
            author: oneLineOrNull(comment.author),
            body: comment.body,
            path: oneLineOrNull(comment.path),
            line: comment.line,
            url: oneLineUrl(comment.url),
            verdict: comment.verdict,
          }))
  const newest = sorted.at(-1)?.createdAt ?? after
  const atCursor =
    newest === after
      ? [...seen, ...sorted.filter((comment) => comment.createdAt === newest).map((c) => c.id)]
      : sorted.filter((comment) => comment.createdAt === newest).map((comment) => comment.id)
  return {
    changes,
    commentsAfter: newest,
    commentIdsAtCursor: [...new Set(atCursor)].slice(-MAX_IDS_AT_CURSOR),
  }
}

/** What the watch remembers of the comments after a read; unchanged when it did not read them. */
export function commentMemory(
  comments: ReturnType<typeof commentFindings> | null,
  state: CommentCursor | null,
  updatedAt: string | null,
) {
  if (comments === null) {
    return {
      commentsRead: state?.commentsRead ?? false,
      commentsAfter: state?.commentsAfter ?? null,
      commentIdsAtCursor: state?.commentIdsAtCursor ?? [],
      updatedAt: state?.updatedAt ?? null,
    }
  }
  return {
    commentsRead: true,
    commentsAfter: comments.commentsAfter,
    commentIdsAtCursor: comments.commentIdsAtCursor,
    updatedAt,
  }
}
