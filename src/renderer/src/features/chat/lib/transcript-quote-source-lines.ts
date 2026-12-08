import type { Element, Root, RootContent } from 'hast'

/**
 * The Markdown blocks a Transcript quote can cite. A table is quoted whole, so its rows are not
 * blocks of their own.
 */
const SOURCE_BLOCK_TAG = /^(?:p|h[1-6]|li|ul|ol|pre|blockquote|table|hr)$/u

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

/** `first-last`: a block's lines (0-based, inclusive) in its message part. */
export function sourceLinesValue(first: number, last: number) {
  return `${String(first)}-${String(last)}`
}

function annotate(node: Root | RootContent, mapping: SourceLineMapping) {
  if (node.type !== 'root' && node.type !== 'element') return
  if (node.type === 'element') annotateElement(node, mapping)
  for (const child of node.children) annotate(child, mapping)
}

function annotateElement(element: Element, mapping: SourceLineMapping) {
  const position = element.position
  if (!SOURCE_BLOCK_TAG.test(element.tagName) || position === undefined) return
  const first = Math.max(0, position.start.line + mapping.lineDelta)
  const last = Math.max(first, position.end.line + mapping.lineDelta)
  // Rendered as `data-source-lines` and `data-source-live`, which the quote's selection reads.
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
  return typeof sourceLines === 'string'
    ? { sourceLines, sourceLive: node?.properties.dataSourceLive === 'true' }
    : {}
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
