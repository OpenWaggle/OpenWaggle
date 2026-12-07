import type { Root, RootContent } from 'hast'
import rehypeSanitize from 'rehype-sanitize'
import remarkParse from 'remark-parse'
import remarkRehype from 'remark-rehype'
import { unified } from 'unified'
import { safeMarkdownSanitizeSchema } from '@/shared/lib/markdown-safety'
import { remarkGfmParse } from '@/shared/lib/remark-gfm-parse'
import { remarkSessionLinks } from './remark-session-links'

/** Markdown → sanitized HAST, with the plugins the transcript renders settled text with. */
const processor = unified()
  .use(remarkParse)
  .use(remarkGfmParse)
  .use(remarkSessionLinks)
  .use(remarkRehype)
  .use(rehypeSanitize, safeMarkdownSanitizeSchema)

export function parseMarkdownToHast(markdown: string) {
  return processor.runSync(processor.parse(markdown))
}

/** The attributes a copy keeps: a link's target and where a numbered list starts. */
function appendNode(parent: Node, node: RootContent, document: Document) {
  if (node.type === 'text') {
    parent.appendChild(document.createTextNode(node.value))
    return
  }
  if (node.type !== 'element') return
  const element = document.createElement(node.tagName)
  const href = node.properties.href
  if (typeof href === 'string') element.setAttribute('href', href)
  const start = node.properties.start
  if (typeof start === 'number') element.setAttribute('start', String(start))
  for (const child of node.children) appendNode(element, child, document)
  parent.appendChild(element)
}

/** A sanitized HAST tree as detached DOM, for the clipboard serializer. */
export function hastToFragment(tree: Root, document: Document) {
  const fragment = document.createDocumentFragment()
  for (const child of tree.children) appendNode(fragment, child, document)
  return fragment
}
