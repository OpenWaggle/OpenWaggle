import type { ChangeRequestReviewCommentDraft } from '@shared/types/change-request-conversation'
import type { GitlabDiffEntry } from './gitlab-driver-diffs'

/*
 * The lines of a file's diff text as GitLab's diff parser counts them (`Gitlab::Diff::Line`, in
 * lib/gitlab/diff at 16.3 and gems/gitlab-diff at 19.6): each line holds both counters, an added
 * line's old counter being the old line that follows it. A line that starts with neither `+`, `-`
 * nor `\` is unchanged, an empty one included (lib/gitlab/diff/parser.rb, `identification_type`).
 * A line comment's position and a range's two ends are built from them.
 */

type LineType = 'new' | 'old' | null

interface DiffLine {
  readonly oldPos: number
  readonly newPos: number
  /** `new` for an added line, `old` for a removed one, `null` for an unchanged one. */
  readonly type: LineType
}

const HEX_RADIX = 16
const HEX_DIGITS_PER_BYTE = 2

const LINE_TYPES = new Map<string, LineType>([
  ['+', 'new'],
  ['-', 'old'],
])

/** The diff line shown as `line` on `side`, or `null` when the diff text does not show it. */
function diffLineAt(diff: string, side: 'left' | 'right', line: number) {
  let oldPos = 0
  let newPos = 0
  const lines = diff.split('\n')
  // The text ends in a newline: GitLab's `each_line` gives no line after it.
  if (lines.at(-1) === '') lines.pop()
  for (const text of lines) {
    const hunk = /^@@ -(?<old>\d+)(?:,\d+)? \+(?<new>\d+)/u.exec(text)?.groups
    if (hunk !== undefined) {
      oldPos = Number(hunk.old)
      newPos = Number(hunk.new)
      continue
    }
    const mark = text.charAt(0)
    // A "No newline at end of file" marker belongs to the line before it.
    if (mark === '\\') continue
    const type = LINE_TYPES.get(mark) ?? null
    const shown = side === 'right' ? type !== 'old' : type !== 'new'
    if (shown && (side === 'right' ? newPos : oldPos) === line) return { oldPos, newPos, type }
    if (type !== 'new') oldPos += 1
    if (type !== 'old') newPos += 1
  }
  return null
}

/**
 * The other side's line of a commented line: none for an added or removed line, the matching
 * line for an unchanged one, which GitLab needs both numbers of.
 */
export function otherSideLine(diff: string, side: 'left' | 'right', line: number) {
  const at = diffLineAt(diff, side, line)
  if (at?.type !== null) return null
  return side === 'right' ? at.oldPos : at.newPos
}

/** `Digest::SHA1.hexdigest` of a path, the first part of each of its GitLab line codes. */
async function sha1Hex(text: string) {
  const digest = await globalThis.crypto.subtle.digest('SHA-1', new TextEncoder().encode(text))
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(HEX_RADIX).padStart(HEX_DIGITS_PER_BYTE, '0'),
  ).join('')
}

/** One end of a range as GitLab's own page sends it: its line code, type and line numbers. */
function rangeEnd(hash: string, at: DiffLine) {
  return {
    line_code: `${hash}_${String(at.oldPos)}_${String(at.newPos)}`,
    type: at.type,
    old_line: at.type === 'new' ? null : at.oldPos,
    new_line: at.type === 'old' ? null : at.newPos,
  }
}

/**
 * A comment's `position.line_range` when it covers several lines: `none` for a one-line comment,
 * `missing` when the diff text does not show both ends.
 */
export async function lineRangeOf(
  entry: GitlabDiffEntry,
  comment: ChangeRequestReviewCommentDraft,
) {
  const { startLine } = comment
  if (startLine === undefined || startLine === comment.line) return 'none' as const
  const diff = entry.diff ?? ''
  const start = diffLineAt(diff, comment.side, startLine)
  const end = diffLineAt(diff, comment.side, comment.line)
  if (start === null || end === null) return 'missing' as const
  // GitLab's `Gitlab::Diff::File#file_path`: the new path, or the old one when there is none.
  const filePath = entry.new_path === '' ? entry.old_path : entry.new_path
  const hash = await sha1Hex(filePath)
  return { start: rangeEnd(hash, start), end: rangeEnd(hash, end) }
}
