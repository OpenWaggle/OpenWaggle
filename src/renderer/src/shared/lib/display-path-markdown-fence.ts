const TAB_STOP = 4
const MAX_FENCE_INDENT = 3
const FENCE_MARKER_STICKY = /`{3,}|~{3,}/uy
const LIST_MARKER_STICKY = /(?:[-+*]|\d{1,9}[.)])/uy

interface OuterListGuard {
  readonly quoteDepth: number
  readonly minIndent: number
}

interface MarkdownFence {
  readonly marker: '`' | '~'
  readonly length: number
  readonly quoteDepth: number
  readonly outerList: OuterListGuard | null
  readonly minContentIndent: number
  readonly maxClosingIndent: number
}

interface MarkdownIndentedCode {
  readonly quoteDepth: number
  readonly outerList: OuterListGuard | null
  readonly minIndent: number
}

export interface MarkdownCodeState {
  fence: MarkdownFence | null
  indentedCode: MarkdownIndentedCode | null
  previousLineBlank: boolean
  listContentColumn: number
  listQuoteDepth: number
  listQuoteColumn: number
}

function skipWhitespace(line: string, startIndex: number, startColumn: number) {
  let index = startIndex
  let column = startColumn
  while (index < line.length && (line[index] === ' ' || line[index] === '\t')) {
    column = line[index] === '\t' ? column + TAB_STOP - (column % TAB_STOP) : column + 1
    index += 1
  }
  return { index, column }
}

function isBlankFrom(line: string, startIndex: number) {
  for (let index = startIndex; index < line.length; index += 1) {
    const ch = line[index]
    if (ch !== ' ' && ch !== '\t' && ch !== '\r') return false
  }
  return true
}

function matchStickyFence(line: string, index: number) {
  FENCE_MARKER_STICKY.lastIndex = index
  const run = FENCE_MARKER_STICKY.exec(line)?.[0]
  const first = run?.[0]
  if (!run || (first !== '`' && first !== '~')) return null
  const marker: '`' | '~' = first
  return { marker, length: run.length, afterIndex: index + run.length }
}

function matchListMarker(line: string, startIndex: number, startColumn: number) {
  LIST_MARKER_STICKY.lastIndex = startIndex
  const raw = LIST_MARKER_STICKY.exec(line)?.[0]
  if (!raw) return null
  const markerEndIndex = startIndex + raw.length
  const nextChar = line[markerEndIndex]
  if (nextChar !== undefined && nextChar !== ' ' && nextChar !== '\t' && nextChar !== '\r') {
    return null
  }
  const markerEndColumn = startColumn + raw.length
  const afterWs = skipWhitespace(line, markerEndIndex, markerEndColumn)
  const blankAfter = isBlankFrom(line, afterWs.index)
  const spaceColumns = afterWs.column - markerEndColumn
  // CommonMark 5.2 Rules 2 & 3: empty item or >=5 spaces after marker sets content at marker + 1.
  const listContentColumn =
    blankAfter || spaceColumns > TAB_STOP ? markerEndColumn + 1 : afterWs.column
  return {
    index: afterWs.index,
    column: afterWs.column,
    listContentColumn,
    isIndentedCodeStart: !blankAfter && spaceColumns > TAB_STOP,
  }
}

function withinContainerIndent(
  wsColumn: number,
  containerColumn: number,
  quoteDepth: number,
  listContentColumn: number,
  listQuoteDepth: number,
) {
  if (wsColumn - containerColumn <= MAX_FENCE_INDENT) return true
  return (
    listContentColumn > 0 &&
    quoteDepth === listQuoteDepth &&
    wsColumn >= listContentColumn &&
    wsColumn - listContentColumn <= MAX_FENCE_INDENT
  )
}

function walkQuotes(line: string, targetDepth: number, outerList: OuterListGuard | null) {
  let index = 0
  let column = 0
  let containerColumn = 0
  for (let quoteDepth = 0; quoteDepth < targetDepth; quoteDepth += 1) {
    const ws = skipWhitespace(line, index, column)
    const minIndent =
      outerList !== null && quoteDepth === outerList.quoteDepth ? outerList.minIndent : 0
    const relative = ws.column - containerColumn
    if (relative < minIndent || relative > minIndent + MAX_FENCE_INDENT || line[ws.index] !== '>') {
      return null
    }
    index = ws.index + 1
    column = ws.column + 1
    if (line[index] === ' ') {
      index += 1
      column += 1
    }
    containerColumn = column
  }
  return { index, column, containerColumn }
}

function checkOpenFenceLine(line: string, open: MarkdownFence) {
  const afterQuotes = walkQuotes(line, open.quoteDepth, open.outerList)
  if (afterQuotes === null) return 'exited-container' as const
  const ws = skipWhitespace(line, afterQuotes.index, afterQuotes.column)
  if (isBlankFrom(line, ws.index)) return 'inside' as const
  const relative = ws.column - afterQuotes.containerColumn
  if (relative < open.minContentIndent) return 'exited-container' as const
  if (relative > open.maxClosingIndent) return 'inside' as const
  const candidate = matchStickyFence(line, ws.index)
  if (
    candidate !== null &&
    candidate.marker === open.marker &&
    candidate.length >= open.length &&
    isBlankFrom(line, candidate.afterIndex)
  ) {
    return 'closed' as const
  }
  return 'inside' as const
}

function checkIndentedCodeLine(line: string, open: MarkdownIndentedCode) {
  const afterQuotes = walkQuotes(line, open.quoteDepth, open.outerList)
  if (afterQuotes === null) return false
  const ws = skipWhitespace(line, afterQuotes.index, afterQuotes.column)
  return isBlankFrom(line, ws.index) || ws.column - afterQuotes.containerColumn >= open.minIndent
}

function parseContainerPrefix(line: string, state: MarkdownCodeState) {
  const prefix = {
    index: 0,
    column: 0,
    quoteDepth: 0,
    quoteColumn: 0,
    containerColumn: 0,
    listContentColumn: state.listContentColumn,
    listQuoteDepth: state.listQuoteDepth,
    listQuoteColumn: state.listQuoteColumn,
    startedListItem: false,
  }

  while (prefix.index < line.length) {
    const ws = skipWhitespace(line, prefix.index, prefix.column)
    const blankRest = isBlankFrom(line, ws.index)
    if (
      !blankRest &&
      prefix.listContentColumn > 0 &&
      prefix.quoteDepth === prefix.listQuoteDepth &&
      ws.column < prefix.listContentColumn
    ) {
      prefix.listContentColumn = 0
      prefix.listQuoteDepth = 0
      prefix.listQuoteColumn = 0
    }
    const allowed = withinContainerIndent(
      ws.column,
      prefix.containerColumn,
      prefix.quoteDepth,
      prefix.listContentColumn,
      prefix.listQuoteDepth,
    )
    if (!allowed || blankRest) {
      prefix.index = ws.index
      prefix.column = ws.column
      return prefix
    }
    if (line[ws.index] === '>') {
      const nextIndex = ws.index + 1 + (line[ws.index + 1] === ' ' ? 1 : 0)
      prefix.index = nextIndex
      prefix.column = ws.column + (nextIndex - ws.index)
      prefix.quoteDepth += 1
      prefix.quoteColumn = prefix.column
      prefix.containerColumn = prefix.column
      continue
    }
    const list = matchListMarker(line, ws.index, ws.column)
    if (list === null) {
      prefix.index = ws.index
      prefix.column = ws.column
      return prefix
    }
    prefix.index = list.index
    prefix.column = list.column
    prefix.containerColumn = list.listContentColumn
    prefix.listContentColumn = list.listContentColumn
    prefix.listQuoteDepth = prefix.quoteDepth
    prefix.listQuoteColumn = prefix.quoteColumn
    prefix.startedListItem = true
    if (list.isIndentedCodeStart) break
  }
  return prefix
}

type ParsedContainerPrefix = ReturnType<typeof parseContainerPrefix>

function syncListState(prefix: ParsedContainerPrefix, state: MarkdownCodeState) {
  if (prefix.quoteDepth < prefix.listQuoteDepth) {
    state.listContentColumn = 0
    state.listQuoteDepth = 0
    state.listQuoteColumn = 0
    return
  }
  state.listContentColumn = prefix.listContentColumn
  state.listQuoteDepth = prefix.listQuoteDepth
  state.listQuoteColumn = prefix.listQuoteColumn
}

function activeListBase(prefix: ParsedContainerPrefix) {
  const inActiveList =
    prefix.listContentColumn > 0 &&
    prefix.quoteDepth === prefix.listQuoteDepth &&
    prefix.column >= prefix.listContentColumn
  return inActiveList ? prefix.listContentColumn : prefix.quoteColumn
}

function outerListGuard(prefix: ParsedContainerPrefix) {
  if (prefix.listContentColumn > 0 && prefix.listQuoteDepth < prefix.quoteDepth) {
    return {
      quoteDepth: prefix.listQuoteDepth,
      minIndent: prefix.listContentColumn - prefix.listQuoteColumn,
    } satisfies OuterListGuard
  }
  return null
}

function openingFenceForLine(line: string, prefix: ParsedContainerPrefix) {
  const allowed = withinContainerIndent(
    prefix.column,
    prefix.containerColumn,
    prefix.quoteDepth,
    prefix.listContentColumn,
    prefix.listQuoteDepth,
  )
  if (!allowed) return null
  const candidate = matchStickyFence(line, prefix.index)
  if (candidate === null) return null
  // CommonMark forbids backticks in a backtick fence's info string (inline code like ```x```).
  if (candidate.marker === '`' && line.includes('`', candidate.afterIndex)) return null
  const minContentIndent = activeListBase(prefix) - prefix.quoteColumn
  return {
    marker: candidate.marker,
    length: candidate.length,
    quoteDepth: prefix.quoteDepth,
    outerList: outerListGuard(prefix),
    minContentIndent,
    maxClosingIndent: minContentIndent + MAX_FENCE_INDENT,
  } satisfies MarkdownFence
}

/**
 * Advances container-aware Markdown code-block state for `line` (fences at top level, inside
 * blockquotes, or inside list items, plus indented code blocks). Returns `true` when `line` is
 * literal code that must stay untouched by display-path shortening.
 */
export function advanceMarkdownCodeState(line: string, state: MarkdownCodeState) {
  if (state.fence !== null) {
    const status = checkOpenFenceLine(line, state.fence)
    if (status === 'inside') return true
    state.fence = null
    if (status === 'closed') {
      state.previousLineBlank = false
      return true
    }
  }
  if (state.indentedCode !== null) {
    if (checkIndentedCodeLine(line, state.indentedCode)) return true
    state.indentedCode = null
  }
  const prefix = parseContainerPrefix(line, state)
  const openingFence = openingFenceForLine(line, prefix)
  if (openingFence !== null) {
    state.fence = openingFence
    state.previousLineBlank = false
    syncListState(prefix, state)
    return true
  }
  const blank = isBlankFrom(line, prefix.index)
  const contentBase = activeListBase(prefix)
  if (
    !blank &&
    prefix.column - contentBase >= TAB_STOP &&
    (state.previousLineBlank || prefix.startedListItem)
  ) {
    state.indentedCode = {
      quoteDepth: prefix.quoteDepth,
      outerList: outerListGuard(prefix),
      minIndent: contentBase - prefix.quoteColumn + TAB_STOP,
    }
    syncListState(prefix, state)
    state.previousLineBlank = false
    return true
  }
  syncListState(prefix, state)
  state.previousLineBlank = blank
  return false
}
