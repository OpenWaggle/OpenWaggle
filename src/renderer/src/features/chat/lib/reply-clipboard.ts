import { findNextVisualizationReferenceMatch } from '@shared/utils/inline-visualization'
import { hastToFragment, parseMarkdownToHast } from './markdown-hast'
import { transcriptClipboardContent } from './transcript-clipboard'

/** The reply without its inline visualization references, which show as charts, not text. */
function withoutVisualizationReferences(markdown: string) {
  let text = ''
  let from = 0
  let match = findNextVisualizationReferenceMatch(markdown, from)
  while (match !== null && match.kind !== 'unterminated') {
    text += markdown.slice(from, match.start)
    from = match.end
    match = findNextVisualizationReferenceMatch(markdown, from)
  }
  return text + markdown.slice(from)
}

/**
 * A reply's Markdown as the transcript shows it, for Copy response as text: formatted HTML for
 * apps that take it, and its plain text for the rest.
 */
export function replyClipboardContent(markdown: string) {
  const tree = parseMarkdownToHast(withoutVisualizationReferences(markdown))
  return transcriptClipboardContent(hastToFragment(tree, document))
}
