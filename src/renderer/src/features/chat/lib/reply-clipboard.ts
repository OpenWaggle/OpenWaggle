import type { Root, RootContent } from 'hast'
import { transcriptClipboardContent } from './transcript-clipboard'
import type { TranscriptSelectionHost } from './transcript-selection-input'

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
function hastToFragment(tree: Root, document: Document) {
  const fragment = document.createDocumentFragment()
  for (const child of tree.children) appendNode(fragment, child, document)
  return fragment
}

/** The reply without its inline visualization references, which show as charts, not text. */
function withoutVisualizationReferences(markdown: string, host: TranscriptSelectionHost) {
  let text = ''
  let from = 0
  let match = host.findNextVisualizationReference(markdown, from)
  while (match !== null && match.kind !== 'unterminated') {
    text += markdown.slice(from, match.start)
    from = match.end
    match = host.findNextVisualizationReference(markdown, from)
  }
  return text + markdown.slice(from)
}

/**
 * A reply's Markdown as the transcript shows it, for Copy response as text: formatted HTML for
 * apps that take it, and its plain text for the rest.
 */
export function replyClipboardContent(markdown: string, host: TranscriptSelectionHost) {
  const tree = host.parseMarkdown(withoutVisualizationReferences(markdown, host))
  return transcriptClipboardContent(hastToFragment(tree, document))
}
