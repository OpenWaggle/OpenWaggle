import type { ChangeRequestDiffSide } from '@shared/types/change-request-conversation'

/*
 * The few lines of a file's patch a review thread was written on, as the host shows above a line
 * comment: the commented line and the lines just before it in the same hunk, as a hunk of its own.
 */

/** How many lines a thread shows: the commented one and those before it. */
const CONTEXT_LINES = 4
const HUNK_HEADER = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/u

interface HunkLine {
  readonly raw: string
  /** Where the line sits on each side: its number there, or where it would go. */
  readonly oldLine: number
  readonly newLine: number
  readonly onOld: boolean
  readonly onNew: boolean
}

function isBodyLine(raw: string) {
  return raw.startsWith('+') || raw.startsWith('-') || raw.startsWith(' ')
}

function hunkOf(lines: readonly HunkLine[]) {
  const first = lines[0]
  if (first === undefined) return null
  const oldCount = lines.filter((line) => line.onOld).length
  const newCount = lines.filter((line) => line.onNew).length
  const header = `@@ -${String(first.oldLine)},${String(oldCount)} +${String(first.newLine)},${String(newCount)} @@`
  return [header, ...lines.map((line) => line.raw)].join('\n')
}

function isTarget(line: HunkLine, target: number, side: ChangeRequestDiffSide) {
  return side === 'left'
    ? line.onOld && line.oldLine === target
    : line.onNew && line.newLine === target
}

/**
 * The hunk of lines up to and including `line` on `side`, as patch text; null when the patch no
 * longer holds that line.
 */
export function patchContext(patch: string, line: number, side: ChangeRequestDiffSide) {
  let oldLine = 0
  let newLine = 0
  let hunk: HunkLine[] = []
  for (const raw of patch.split('\n')) {
    const header = HUNK_HEADER.exec(raw)
    if (header) {
      const [, oldStart, newStart] = header
      oldLine = Number(oldStart)
      newLine = Number(newStart)
      hunk = []
      continue
    }
    if (!isBodyLine(raw)) continue
    const read: HunkLine = {
      raw,
      oldLine,
      newLine,
      onOld: !raw.startsWith('+'),
      onNew: !raw.startsWith('-'),
    }
    if (read.onOld) oldLine += 1
    if (read.onNew) newLine += 1
    hunk.push(read)
    if (isTarget(read, line, side)) return hunkOf(hunk.slice(-CONTEXT_LINES))
  }
  return null
}
