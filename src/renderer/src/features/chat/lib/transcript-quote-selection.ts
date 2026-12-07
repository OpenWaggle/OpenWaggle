import { rangeClipboardContent } from './transcript-clipboard'
import type { TranscriptQuoteExcerpt } from './transcript-quote-payload'
import type { RegisteredQuotablePart } from './transcript-quote-parts'
import type { TranscriptSelectionHost } from './transcript-selection-input'

/**
 * The attribute naming a rendered block's lines (`first-last`, 0-based, inclusive) in its message
 * part, written by `transcript-quote-source-lines.ts` as the HAST property `dataSourceLines`.
 */
const SOURCE_LINES_ATTRIBUTE = 'data-source-lines'
const SOURCE_BLOCK_SELECTOR = `[${SOURCE_LINES_ATTRIBUTE}]`
/** Marks a block of a streaming answer's live tail, whose source is still growing. */
const SOURCE_LIVE_ATTRIBUTE = 'data-source-live'

/**
 * A fence's opening line: its code starts on the next one. A fence in a blockquote or a list item
 * starts after the container's `>` markers and indentation, or after the item's marker.
 */
const FENCE_OPENING = /^(?:[ \t]*>)*[ \t]*(?:(?:[-+*]|\d{1,9}[.)])[ \t]+)?(?:`{3,}|~{3,})/u

interface SourceBlock {
  readonly element: Element
  readonly first: number
  readonly last: number
}

type RangeEdge = 'start' | 'end'

function elementOf(node: Node) {
  return node instanceof Element ? node : node.parentElement
}

/** Reads a block's source lines attribute, or null when it is missing or malformed. */
export function parseSourceLines(value: string | null | undefined) {
  const [, firstText, lastText] = /^(\d+)-(\d+)$/u.exec(value ?? '') ?? []
  if (firstText === undefined || lastText === undefined) return null
  const first = Number(firstText)
  const last = Number(lastText)
  return last >= first ? { first, last } : null
}

function sourceBlock(element: Element | null) {
  const lines = parseSourceLines(element?.getAttribute(SOURCE_LINES_ATTRIBUTE))
  if (element === null || lines === null) return null
  const block: SourceBlock = { element, ...lines }
  return block
}

/** The node a range boundary sits at: the child it is before (start) or after (end). */
function boundaryNode(container: Node, offset: number, edge: RangeEdge) {
  if (container instanceof Element && container.childNodes.length > 0) {
    const child = container.childNodes[edge === 'start' ? offset : offset - 1]
    if (child !== undefined) return child
  }
  return container
}

/**
 * The innermost source block holding a range boundary; for a boundary between blocks, the first
 * (start) or last (end) block the range reaches.
 */
function boundaryBlock(part: Element, range: Range, edge: RangeEdge) {
  const node =
    edge === 'start'
      ? boundaryNode(range.startContainer, range.startOffset, edge)
      : boundaryNode(range.endContainer, range.endOffset, edge)
  const enclosing = elementOf(node)?.closest(SOURCE_BLOCK_SELECTOR) ?? null
  if (enclosing !== null && part.contains(enclosing)) return sourceBlock(enclosing)
  const reached = [...part.querySelectorAll(SOURCE_BLOCK_SELECTOR)].filter((element) =>
    range.intersectsNode(element),
  )
  return sourceBlock((edge === 'start' ? reached[0] : reached.at(-1)) ?? null)
}

/** The part line a range boundary falls on, inside its block. */
function boundaryLine(
  block: SourceBlock,
  range: Range,
  edge: RangeEdge,
  lines: readonly string[],
  countLines: (text: string) => number,
) {
  const container = edge === 'start' ? range.startContainer : range.endContainer
  const offset = edge === 'start' ? range.startOffset : range.endOffset
  if (!block.element.contains(container)) return edge === 'start' ? block.first : block.last
  const before = block.element.ownerDocument.createRange()
  before.setStart(block.element, 0)
  before.setEnd(container, offset)
  const fenced = block.element.querySelector('pre') !== null
  const codeStart = fenced && FENCE_OPENING.test(lines[block.first] ?? '') ? 1 : 0
  const line = block.first + codeStart + countLines(before.toString())
  return Math.min(Math.max(line, block.first), block.last)
}

/** The range, clipped to one part. */
function rangeWithin(range: Range, part: Element) {
  const clipped = range.cloneRange()
  if (!part.contains(range.startContainer)) clipped.setStart(part, 0)
  if (!part.contains(range.endContainer)) clipped.setEnd(part, part.childNodes.length)
  return clipped
}

function partExcerpt(
  range: Range,
  part: Element,
  registered: RegisteredQuotablePart,
  host: TranscriptSelectionHost,
) {
  const clipped = rangeWithin(range, part)
  // As the transcript shows it: blocks on their own lines, list items with their markers.
  const highlighted = rangeClipboardContent(clipped).text
  if (highlighted.trim().length === 0) return null
  const lines = registered.text.split('\n')
  const lastLine = lines.length - 1
  const start = boundaryBlock(part, clipped, 'start')
  const end = boundaryBlock(part, clipped, 'end')
  const first = Math.min(start?.first ?? 0, end?.first ?? 0, lastLine)
  const last = Math.min(Math.max(start?.last ?? lastLine, end?.last ?? lastLine), lastLine)
  const highlightFirst =
    start === null ? first : boundaryLine(start, clipped, 'start', lines, host.countLines)
  const highlightLast =
    end === null ? last : boundaryLine(end, clipped, 'end', lines, host.countLines)
  const live = [start, end].some((block) => block?.element.hasAttribute(SOURCE_LIVE_ATTRIBUTE))
  const excerpt: TranscriptQuoteExcerpt = {
    kind: registered.kind,
    agentName: registered.agentName,
    model: registered.model,
    sentAt: registered.sentAt,
    source: lines.slice(first, last + 1).join('\n'),
    highlightedLines: {
      first: Math.max(0, highlightFirst - first),
      last: Math.max(0, Math.min(highlightLast, last) - first),
    },
    highlighted,
    incomplete: registered.streaming && live,
  }
  return excerpt
}

/** The quotable parts a range reaches, in document order. */
function quotableParts(range: Range, selector: string) {
  const common = elementOf(range.commonAncestorContainer)
  if (common === null) return []
  const enclosing = common.closest(selector)
  if (enclosing !== null) return [enclosing]
  return [...common.querySelectorAll(selector)].filter((part) => range.intersectsNode(part))
}

/**
 * A selection in the transcript as Transcript quote excerpts: one per assistant reply or reasoning
 * part it reaches, each with the whole source blocks it touches and the words it highlights.
 * Anything else it crosses, such as tool rows and user messages, is left out.
 */
export function transcriptQuoteExcerpts(range: Range, host: TranscriptSelectionHost) {
  return quotableParts(range, host.quotablePartSelector).flatMap((part) => {
    const registered = host.registeredQuotablePart(part)
    if (registered === null) return []
    const excerpt = partExcerpt(range, part, registered, host)
    return excerpt === null ? [] : [excerpt]
  })
}

/** Whether a selection reaches any quotable part, so the transcript offers its actions. */
export function reachesQuotablePart(range: Range, host: TranscriptSelectionHost) {
  return quotableParts(range, host.quotablePartSelector).length > 0
}
