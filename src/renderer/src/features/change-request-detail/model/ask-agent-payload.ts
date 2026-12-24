import type {
  ChangeRequestComment,
  ChangeRequestReviewThread,
} from '@shared/types/change-request-conversation'
import { extractDiffSnippet, formatSingleReviewComment } from '@/features/diff-panel/lib'

/*
 * "Ask the agent" (story 30): a review comment as the context the Changes panel's review sends,
 * the same `<review_comment>` block, so the agent reads both the same way. The comment's author
 * and the request lead it, since the agent did not write it and may not know the request.
 */

/** A thread on a file's line: the only kind a review comment block can name. */
export interface PlacedThread extends ChangeRequestReviewThread {
  readonly path: string
  readonly line: number
}

export function isPlacedThread(thread: ChangeRequestReviewThread): thread is PlacedThread {
  return thread.path !== null && thread.line !== null
}

/** The attachment's text and its chip's name, `review-comment-cli-runner.ts-L41.md`. */
export function askAgentAttachment(input: {
  readonly requestUrl: string
  readonly thread: PlacedThread
  readonly comment: ChangeRequestComment
  /** The file's patch as the host gave it, for the lines around the comment; null unread. */
  readonly patch: string | null
}) {
  const { thread, comment, requestUrl, patch } = input
  const author = comment.author === null ? 'Someone' : `@${comment.author.login}`
  const block = formatSingleReviewComment({
    id: comment.id,
    filePath: thread.path,
    startLine: thread.line,
    endLine: thread.line,
    content: comment.body,
    createdAt: Date.parse(comment.createdAt),
    diff: patch === null ? '' : extractDiffSnippet(patch, thread.line, thread.line),
  })
  const file = thread.path.split('/').at(-1) ?? thread.path
  return {
    text: `${author} left this review comment on ${requestUrl}.\n\n${block}`,
    name: `review-comment-${file}-L${String(thread.line)}.md`,
    subject: 'the review comment',
  }
}
