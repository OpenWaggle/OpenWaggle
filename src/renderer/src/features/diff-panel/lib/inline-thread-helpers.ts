import type { SourceControlProviderId } from '@shared/types/change-request'
import type { ChangeRequestReviewThread } from '@shared/types/change-request-conversation'
import type { GitFileDiff } from '@shared/types/git'
import { extractDiffSnippet, formatFence } from './review-comment-payload'

/** Provider-specific short Change request noun for buttons (`Add to PR` / `Add to MR`). */
export function changeRequestShortNoun(provider: SourceControlProviderId | null | undefined) {
  const noun: 'PR' | 'MR' = provider === 'gitlab' ? 'MR' : 'PR'
  return noun
}

/** Count unresolved inline review threads across all files (or for one file). */
export function unresolvedThreads(threads: readonly ChangeRequestReviewThread[]) {
  return threads.filter(
    (thread) => !thread.resolved && thread.path !== null && thread.line !== null && thread.line > 0,
  )
}

/** Build a map of `filePath -> thread count` for navigator badges. */
export function threadCountsByPath(threads: readonly ChangeRequestReviewThread[]) {
  const counts = new Map<string, number>()
  for (const thread of threads) {
    if (thread.path === null || thread.line === null || thread.line <= 0) continue
    counts.set(thread.path, (counts.get(thread.path) ?? 0) + 1)
  }
  return counts
}

/**
 * Format an existing PR/MR review thread into a message sent to the currently open Session when
 * the reviewer clicks "Ask agent" / "Send to agent" on the thread.
 */
export function formatThreadForAgent(
  thread: ChangeRequestReviewThread,
  fileDiff: GitFileDiff | undefined,
  extraContext?: { readonly sourceLabel?: string; readonly changeRequestUrl?: string },
) {
  const filePath = thread.path ?? 'unknown'
  const line = thread.line ?? 1
  const snippet = fileDiff ? extractDiffSnippet(fileDiff.diff, line, line) : ''
  const transcript = thread.comments
    .map((comment) => {
      const author = comment.author?.login ?? 'reviewer'
      return `@${author}: ${comment.body.trim()}`
    })
    .join('\n\n')

  const attrs = [
    `file="${filePath.replaceAll('"', '&quot;')}"`,
    `lines="${String(line)}"`,
    ...(extraContext?.changeRequestUrl
      ? [`pr="${extraContext.changeRequestUrl.replaceAll('"', '&quot;')}"`]
      : []),
    ...(extraContext?.sourceLabel
      ? [`source="${extraContext.sourceLabel.replaceAll('"', '&quot;')}"`]
      : []),
  ].join(' ')

  const parts = [`<review_comment ${attrs}>`]
  if (snippet.length > 0) parts.push(formatFence('diff', snippet))
  parts.push(transcript, '</review_comment>')
  return parts.join('\n')
}
