import type { Element, Root, RootContent } from 'hast'

/**
 * The Markdown blocks a Transcript quote can cite. A table is quoted whole, so its rows are not
 * blocks of their own.
 */
const SOURCE_BLOCK_TAGS: ReadonlySet<string> = new Set([
  'p',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'li',
  'ul',
  'ol',
  'pre',
  'blockquote',
  'table',
  'hr',
])

/** The attribute naming a rendered block's lines (0-based, inclusive) in its message part. */
export const SOURCE_LINES_ATTRIBUTE = 'data-source-lines'
/** Marks a block of a streaming answer's live tail, whose source is still growing. */
export const SOURCE_LIVE_ATTRIBUTE = 'data-source-live'

export interface SourceLineMapping {
  /** Added to a parsed document's 1-based line to give its 0-based line in the message part. */
  readonly lineDelta: number
  readonly live: boolean
}

export function countLines(text: string) {
  let lines = 0
  for (const character of text) if (character === '\n') lines += 1
  return lines
}

/** `first-last`, as `SOURCE_LINES_ATTRIBUTE` holds it. */
export function sourceLinesValue(first: number, last: number) {
  return `${String(first)}-${String(last)}`
}

/** Reads `SOURCE_LINES_ATTRIBUTE`, or null when it is missing or malformed. */
export function parseSourceLines(value: string | null | undefined) {
  const [, firstText, lastText] = /^(\d+)-(\d+)$/u.exec(value ?? '') ?? []
  if (firstText === undefined || lastText === undefined) return null
  const first = Number(firstText)
  const last = Number(lastText)
  return last >= first ? { first, last } : null
}

function annotate(node: Root | RootContent, mapping: SourceLineMapping) {
  if (node.type !== 'root' && node.type !== 'element') return
  if (node.type === 'element') annotateElement(node, mapping)
  for (const child of node.children) annotate(child, mapping)
}

function annotateElement(element: Element, mapping: SourceLineMapping) {
  const position = element.position
  if (!SOURCE_BLOCK_TAGS.has(element.tagName) || position === undefined) return
  const first = Math.max(0, position.start.line + mapping.lineDelta)
  const last = Math.max(first, position.end.line + mapping.lineDelta)
  element.properties.dataSourceLines = sourceLinesValue(first, last)
  if (mapping.live) element.properties.dataSourceLive = 'true'
}

/**
 * Tags every rendered Markdown block with the lines it came from, so a selection in the transcript
 * can be traced back to the agent's own Markdown. Runs after sanitizing, which keeps positions.
 */
export function annotateSourceLines(tree: Root, mapping: SourceLineMapping) {
  annotate(tree, mapping)
  return tree
}

/** `annotateSourceLines` as a rehype plugin, for react-markdown. */
export function rehypeSourceLines(mapping: SourceLineMapping) {
  return (tree: Root) => {
    annotateSourceLines(tree, mapping)
  }
}

/** The block's part lines, which the code block carries for a Transcript quote. */
export function codeBlockSourceProps(node: Element | undefined) {
  const sourceLines = node?.properties.dataSourceLines
  return {
    ...(typeof sourceLines === 'string' ? { sourceLines } : {}),
    ...(node?.properties.dataSourceLive === 'true' ? { sourceLive: true } : {}),
  }
}

/**
 * Maps a parsed document's lines to the part's: `parsed` is `text` with any reference definitions
 * put in front, and `text` starts at the part's 0-based `sourceLine`. Shortening display paths
 * rewrites lines but never adds or removes one.
 */
export function sourceMapping(parsed: string, text: string, sourceLine: number, live: boolean) {
  const prefixLines = countLines(parsed.slice(0, parsed.length - text.length))
  const mapping: SourceLineMapping = { lineDelta: sourceLine - 1 - prefixLines, live }
  return mapping
}
