import type { ChangeRequestDiffSide } from '@shared/types/change-request-conversation'
import type { ChangeRequestReviewDraftComment } from '@shared/types/change-request-review-draft'
import type { DiffCodeViewReview } from '@/features/diff-panel/components'

/*
 * Draft line comments against the diff on screen: where a comment sits, whether its lines are still
 * in the patch, and the shapes the diff view and the review submission take.
 */

type ReviewComment = DiffCodeViewReview['comments'][number]
export type CommentLocation = NonNullable<DiffCodeViewReview['activeCommentLocation']>

const OLD_START_GROUP = 1
const NEW_START_GROUP = 2
const HUNK_HEADER = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/u

export interface PatchLines {
  /** Line numbers of the old side (removed and context lines). */
  readonly left: ReadonlySet<number>
  /** Line numbers of the new side (added and context lines). */
  readonly right: ReadonlySet<number>
}

/** The line numbers each side of a patch shows, which a comment can be written on. */
export function patchLines(patch: string) {
  const left = new Set<number>()
  const right = new Set<number>()
  let oldLine = 0
  let newLine = 0
  for (const line of patch.split('\n')) {
    const hunk = HUNK_HEADER.exec(line)
    if (hunk !== null) {
      oldLine = Number(hunk[OLD_START_GROUP])
      newLine = Number(hunk[NEW_START_GROUP])
      continue
    }
    const mark = line.charAt(0)
    if (mark === '-' || mark === ' ') left.add(oldLine++)
    if (mark === '+' || mark === ' ') right.add(newLine++)
  }
  const lines: PatchLines = { left, right }
  return lines
}

/** A comment on a removed line is on the old side; any other on the new side. */
export function sideOf(location: CommentLocation) {
  const side: ChangeRequestDiffSide = location.lineType === 'remove' ? 'left' : 'right'
  return side
}

function firstLine(comment: Pick<ChangeRequestReviewDraftComment, 'line' | 'startLine'>) {
  return comment.startLine ?? comment.line
}

/**
 * Whether a comment's lines are in the patch on screen. An outdated comment (written on another
 * head) never is; a comment on a file whose patch is not read is taken as placed.
 */
export function isPlaced(comment: ChangeRequestReviewDraftComment, lines: PatchLines | null) {
  if (comment.outdated) return false
  if (lines === null) return true
  const side = comment.side === 'left' ? lines.left : lines.right
  return side.has(firstLine(comment)) && side.has(comment.line)
}

/** A draft comment as the diff view draws a saved comment. */
export function toReviewComment(comment: ChangeRequestReviewDraftComment) {
  const shown: ReviewComment = {
    id: comment.id,
    filePath: comment.path,
    startLine: firstLine(comment),
    endLine: comment.line,
    content: comment.body,
    createdAt: comment.createdAt,
    diff: '',
    lineType: comment.side === 'left' ? 'remove' : 'add',
  }
  return shown
}

/** "line 12" or "lines 12–14". */
export function lineRangeText(
  comment: Pick<ChangeRequestReviewDraftComment, 'line' | 'startLine'>,
) {
  const start = firstLine(comment)
  return start === comment.line
    ? `line ${String(comment.line)}`
    : `lines ${String(start)}–${String(comment.line)}`
}

/** A selected range as the fields of a draft comment. */
export function locationFields(location: CommentLocation) {
  const end = location.endLine ?? location.line
  return {
    path: location.filePath,
    line: end,
    side: sideOf(location),
    ...(location.line < end ? { startLine: location.line } : {}),
  }
}

/** A draft comment as a submitted review carries it. */
export function submittedComment(comment: ChangeRequestReviewDraftComment) {
  return {
    path: comment.path,
    line: comment.line,
    side: comment.side,
    ...(comment.startLine === undefined || comment.startLine >= comment.line
      ? {}
      : { startLine: comment.startLine }),
    body: comment.body,
  }
}
