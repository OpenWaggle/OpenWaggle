import remarkParse from 'remark-parse'
import { unified } from 'unified'
import { formatDisplayPathsInText } from './display-path'
import { remarkGfmParse } from './remark-gfm-parse'

const markdownParser = unified().use(remarkParse).use(remarkGfmParse)
const MAY_CONTAIN_CODE = /[`~\t]| {4}/u

interface CodeSpan {
  readonly start: number
  readonly end: number
}

interface MarkdownAstPoint {
  // explicit undefined: unist Point.offset allows undefined under exactOptionalPropertyTypes
  readonly offset?: number | undefined
}

interface MarkdownAstPosition {
  // explicit undefined: unist Position bounds allow undefined under exactOptionalPropertyTypes
  readonly start?: MarkdownAstPoint | undefined
  // explicit undefined: unist Position bounds allow undefined under exactOptionalPropertyTypes
  readonly end?: MarkdownAstPoint | undefined
}

/** The mdast shape read from `remark-parse`; mdast's own node types are not a direct dependency. */
interface MarkdownAstNode {
  readonly type: string
  // explicit undefined: unist Node.position allows undefined under exactOptionalPropertyTypes
  readonly position?: MarkdownAstPosition | undefined
  // explicit undefined: mdast Parent.children allows undefined under exactOptionalPropertyTypes
  readonly children?: readonly MarkdownAstNode[] | undefined
}

function collectCodeSpans(node: MarkdownAstNode, spans: CodeSpan[]) {
  if (node.type === 'code' || node.type === 'inlineCode') {
    const start = node.position?.start?.offset
    const end = node.position?.end?.offset
    if (typeof start === 'number' && typeof end === 'number' && end > start) {
      spans.push({ start, end })
    }
    return
  }
  if (!node.children) return
  for (const child of node.children) collectCodeSpans(child, spans)
}

/**
 * Shorten paths in Markdown prose while preserving the exact contents of inline, fenced, and
 * indented code blocks using the same CommonMark + GFM parser the transcript renders with.
 */
export function formatDisplayPathsInMarkdown(
  markdown: string,
  roots: readonly (string | null | undefined)[],
) {
  if (!MAY_CONTAIN_CODE.test(markdown)) return formatDisplayPathsInText(markdown, roots)

  const tree = markdownParser.parse(markdown)
  const spans: CodeSpan[] = []
  collectCodeSpans(tree, spans)
  if (spans.length === 0) return formatDisplayPathsInText(markdown, roots)

  let result = ''
  let cursor = 0
  for (const span of spans) {
    if (span.start < cursor) continue
    result += formatDisplayPathsInText(markdown.slice(cursor, span.start), roots)
    result += markdown.slice(span.start, span.end)
    cursor = span.end
  }
  return result + formatDisplayPathsInText(markdown.slice(cursor), roots)
}
