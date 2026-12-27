const TAB_STOP = 4
const MAX_FENCE_INDENT = 3
const FENCE_MARKER_STICKY = /`{3,}|~{3,}/uy
const LIST_MARKER_STICKY = /(?:[-+*]|\d{1,9}[.)])(?:[ \t]+|$)/uy

interface MarkdownFence {
  readonly marker: '`' | '~'
  readonly length: number
  readonly quoteDepth: number
  /** Container column before the first blockquote marker on the opening line (for list-nested quotes). */
  readonly preQuoteIndent: number
  /** Maximum column indent allowed before the closing fence after all blockquote markers. */
  readonly maxClosingIndent: number
}

export interface MarkdownCodeState {
  fence: MarkdownFence | null
  indentedCode: boolean
  previousLineBlank: boolean
  /** Content column of an active list item, or 0 outside a list. */
  listContentColumn: number
  /** Blockquote depth at which the active list opened. */
  listQuoteDepth: number
}

function advanceColumn(column: number, character: string) {
  return character === '\t' ? column + TAB_STOP - (column % TAB_STOP) : column + 1
}

function skipWhitespace(line: string, startIndex: number, startColumn: number) {
  let index = startIndex
  let column = startColumn
  while (index < line.length) {
    const character = line[index]
    if (character !== ' ' && character !== '\t') break
    column = advanceColumn(column, character)
    index += 1
  }
  return { index, column }
}

function columnAfterSpan(line: string, startIndex: number, endIndex: number, startColumn: number) {
  let column = startColumn
  for (let index = startIndex; index < endIndex; index += 1) {
    column = advanceColumn(column, line[index] ?? '')
  }
  return column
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

function matchStickyFence(line: string, index: number) {
  FENCE_MARKER_STICKY.lastIndex = index
  const match = FENCE_MARKER_STICKY.exec(line)
  const run = match?.[0]
  if (!run) return null
  const first = run[0]
  if (first !== '`' && first !== '~') return null
  const marker: '`' | '~' = first
  return { marker, length: run.length, afterIndex: index + run.length }
}

function hasOnlyTrailingWhitespace(line: string, startIndex: number) {
  for (let index = startIndex; index < line.length; index += 1) {
    const character = line[index]
    if (character !== ' ' && character !== '\t' && character !== '\r') return false
  }
  return true
}

function hasBacktickAfter(line: string, startIndex: number) {
  for (let index = startIndex; index < line.length; index += 1) {
    if (line[index] === '`') return true
  }
  return false
}

/**
 * Checks a line while `open` is active:
 * - `'exited-quote'` when the line leaves the fence's blockquote container;
 * - `'closed'` when the line is a valid closing fence;
 * - `'inside'` when the line stays literal code inside the fence.
 */
function checkOpenFenceLine(line: string, open: MarkdownFence) {
  let index = 0
  let column = 0
  let containerColumn = 0
  let quoteDepth = 0

  while (quoteDepth < open.quoteDepth) {
    const ws = skipWhitespace(line, index, column)
    const allowedIndent =
      quoteDepth === 0 ? open.preQuoteIndent + MAX_FENCE_INDENT : MAX_FENCE_INDENT
    if (ws.column - containerColumn > allowedIndent || line[ws.index] !== '>') {
      return 'exited-quote' as const
    }
    index = ws.index + 1
    column = ws.column + 1
    if (line[index] === ' ') {
      index += 1
      column += 1
    }
    containerColumn = column
    quoteDepth += 1
  }

  const ws = skipWhitespace(line, index, column)
  if (ws.column - containerColumn > open.maxClosingIndent) return 'inside' as const
  const candidate = matchStickyFence(line, ws.index)
  if (
    candidate !== null &&
    candidate.marker === open.marker &&
    candidate.length >= open.length &&
    hasOnlyTrailingWhitespace(line, candidate.afterIndex)
  ) {
    return 'closed' as const
  }
  return 'inside' as const
}

interface ParsedContainerPrefix {
  readonly index: number
  readonly column: number
  readonly quoteDepth: number
  readonly containerColumn: number
  readonly preQuoteIndent: number
  readonly listContentColumn: number
  readonly listQuoteDepth: number
}

function parseContainerPrefix(line: string, state: MarkdownCodeState) {
  let index = 0
  let column = 0
  let containerColumn = 0
  let quoteDepth = 0
  let preQuoteIndent = 0
  let listContentColumn = state.listContentColumn
  let listQuoteDepth = state.listQuoteDepth

  while (index < line.length) {
    const ws = skipWhitespace(line, index, column)
    const allowed = withinContainerIndent(
      ws.column,
      containerColumn,
      quoteDepth,
      listContentColumn,
      listQuoteDepth,
    )
    if (!allowed) {
      return {
        index: ws.index,
        column: ws.column,
        quoteDepth,
        containerColumn,
        preQuoteIndent,
        listContentColumn,
        listQuoteDepth,
      }
    }
    if (line[ws.index] === '>') {
      if (quoteDepth === 0) preQuoteIndent = ws.column
      index = ws.index + 1
      column = ws.column + 1
      if (line[index] === ' ') {
        index += 1
        column += 1
      }
      containerColumn = column
      quoteDepth += 1
      continue
    }
    LIST_MARKER_STICKY.lastIndex = ws.index
    const listMatch = LIST_MARKER_STICKY.exec(line)
    if (listMatch) {
      const endIndex = ws.index + listMatch[0].length
      column = columnAfterSpan(line, ws.index, endIndex, ws.column)
      index = endIndex
      containerColumn = column
      listContentColumn = column
      listQuoteDepth = quoteDepth
      continue
    }
    return {
      index: ws.index,
      column: ws.column,
      quoteDepth,
      containerColumn,
      preQuoteIndent,
      listContentColumn,
      listQuoteDepth,
    }
  }

  return {
    index,
    column,
    quoteDepth,
    containerColumn,
    preQuoteIndent,
    listContentColumn,
    listQuoteDepth,
  }
}

function syncListState(prefix: ParsedContainerPrefix, blank: boolean, state: MarkdownCodeState) {
  if (prefix.quoteDepth < state.listQuoteDepth) {
    state.listContentColumn = 0
    state.listQuoteDepth = 0
    return
  }
  if (
    prefix.listContentColumn !== state.listContentColumn ||
    prefix.listQuoteDepth !== state.listQuoteDepth
  ) {
    state.listContentColumn = prefix.listContentColumn
    state.listQuoteDepth = prefix.listQuoteDepth
    return
  }
  if (!blank && state.listContentColumn > 0 && prefix.quoteDepth === state.listQuoteDepth) {
    if (prefix.column < state.listContentColumn) {
      state.listContentColumn = 0
      state.listQuoteDepth = 0
    }
  }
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
  if (candidate.marker === '`' && hasBacktickAfter(line, candidate.afterIndex)) return null
  const inActiveList =
    prefix.listContentColumn > 0 &&
    prefix.quoteDepth === prefix.listQuoteDepth &&
    prefix.column >= prefix.listContentColumn
  const containerBase = inActiveList ? prefix.listContentColumn : prefix.containerColumn
  return {
    marker: candidate.marker,
    length: candidate.length,
    quoteDepth: prefix.quoteDepth,
    preQuoteIndent: prefix.preQuoteIndent,
    maxClosingIndent: containerBase - prefix.containerColumn + MAX_FENCE_INDENT,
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
    if (status === 'closed') return true
  }

  const prefix = parseContainerPrefix(line, state)
  const openingFence = openingFenceForLine(line, prefix)
  if (openingFence !== null) {
    state.fence = openingFence
    state.previousLineBlank = false
    syncListState(prefix, false, state)
    return true
  }

  const blank = prefix.index >= line.length || hasOnlyTrailingWhitespace(line, prefix.index)
  const codeIndented = skipWhitespace(line, 0, 0).column >= TAB_STOP
  if (state.indentedCode && (blank || codeIndented)) return true
  state.indentedCode = false
  if (codeIndented && state.previousLineBlank && state.listContentColumn === 0) {
    state.indentedCode = true
    state.previousLineBlank = false
    return true
  }

  syncListState(prefix, blank, state)
  state.previousLineBlank = blank
  return false
}
