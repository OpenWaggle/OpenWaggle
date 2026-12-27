interface MarkdownFence {
  readonly marker: '`' | '~'
  readonly length: number
  readonly quoteDepth: number
  readonly prefixLength: number
}

export interface MarkdownCodeState {
  fence: MarkdownFence | null
  indentedCode: boolean
  previousLineBlank: boolean
  inList: boolean
}

const FENCE_MARKER_PATTERN = /^(`{3,}|~{3,})/u
const BLOCKQUOTE_PREFIX_PATTERN = /^(?: {0,3}>[ \t]?)/u
const LIST_MARKER_PREFIX_PATTERN = /^(?:[-+*]|\d{1,9}[.)])[ \t]+/u
const MAX_TOP_LEVEL_FENCE_INDENT = 3

function stripBlockquotePrefix(line: string) {
  let cursor = 0
  let quoteDepth = 0
  while (cursor < line.length) {
    const match = BLOCKQUOTE_PREFIX_PATTERN.exec(line.slice(cursor))
    if (!match) break
    cursor += match[0].length
    quoteDepth += 1
  }
  return { quoteDepth, offset: cursor }
}

function fencePrefixOffset(line: string, quoteOffset: number, allowDeepIndent: boolean) {
  let cursor = quoteOffset
  while (cursor < line.length) {
    const segmentStart = cursor
    while (cursor < line.length && (line[cursor] === ' ' || line[cursor] === '\t')) cursor += 1
    const listMatch = LIST_MARKER_PREFIX_PATTERN.exec(line.slice(cursor))
    if (!listMatch) {
      if (!allowDeepIndent && cursor - segmentStart > MAX_TOP_LEVEL_FENCE_INDENT) return null
      return cursor
    }
    cursor += listMatch[0].length
  }
  return cursor
}

function markdownFence(line: string, allowDeepIndent: boolean) {
  const { quoteDepth, offset: quoteOffset } = stripBlockquotePrefix(line)
  const markerOffset = fencePrefixOffset(line, quoteOffset, allowDeepIndent)
  if (markerOffset === null) return null
  const match = FENCE_MARKER_PATTERN.exec(line.slice(markerOffset))
  const markerRun = match?.[1]
  const marker = markerRun?.[0]
  if (!markerRun || (marker !== '`' && marker !== '~')) return null
  return {
    marker,
    length: markerRun.length,
    quoteDepth,
    prefixLength: markerOffset + markerRun.length,
  } satisfies MarkdownFence
}

function opensMarkdownFence(line: string, candidate: MarkdownFence | null) {
  if (candidate === null) return false
  // CommonMark forbids backticks in a backtick fence's info string (inline code like ```x```).
  return candidate.marker !== '`' || !line.slice(candidate.prefixLength).includes('`')
}

function closesMarkdownFence(line: string, candidate: MarkdownFence | null, open: MarkdownFence) {
  return (
    candidate?.marker === open.marker &&
    candidate.quoteDepth === open.quoteDepth &&
    candidate.length >= open.length &&
    line.slice(candidate.prefixLength).trim() === ''
  )
}

function updateListContext(line: string, state: MarkdownCodeState) {
  const { offset } = stripBlockquotePrefix(line)
  const trimmed = line.slice(offset)
  if (trimmed.trim() === '') return
  if (LIST_MARKER_PREFIX_PATTERN.test(trimmed.trimStart())) {
    state.inList = true
    return
  }
  if (!/^[ \t]/.test(trimmed)) state.inList = false
}

/**
 * Advances container-aware Markdown code-block state for `line` (fences at top level, inside
 * blockquotes, or inside list items, plus indented code blocks). Returns `true` when `line` is
 * literal code that must stay untouched by display-path shortening.
 */
export function advanceMarkdownCodeState(line: string, state: MarkdownCodeState) {
  if (state.fence) {
    if (stripBlockquotePrefix(line).quoteDepth < state.fence.quoteDepth) {
      state.fence = null
    } else {
      const closingCandidate = markdownFence(line, true)
      if (closesMarkdownFence(line, closingCandidate, state.fence)) state.fence = null
      return true
    }
  }
  const openingCandidate = markdownFence(line, state.inList)
  if (opensMarkdownFence(line, openingCandidate)) {
    state.fence = openingCandidate
    state.previousLineBlank = false
    updateListContext(line, state)
    return true
  }

  const blank = line.trim() === ''
  const codeIndented = /^(?: {4}|\t)/.test(line)
  if (state.indentedCode && (blank || codeIndented)) return true
  state.indentedCode = false
  if (codeIndented && state.previousLineBlank && !state.inList) {
    state.indentedCode = true
    state.previousLineBlank = false
    return true
  }

  updateListContext(line, state)
  state.previousLineBlank = blank
  return false
}
