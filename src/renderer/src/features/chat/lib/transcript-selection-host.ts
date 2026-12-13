import { ATTACHMENT } from '@shared/constants/resource-limits'
import { findNextVisualizationReferenceMatch } from '@shared/utils/inline-visualization'
import { appendContextAttachmentToComposer } from '@/features/composer/lib'
import { api } from '@/shared/lib/ipc'
import { useUIStore } from '@/shell/ui-store'
import { parseMarkdownToHast } from './markdown-hast'
import { QUOTABLE_PART_SELECTOR, registeredQuotablePart } from './transcript-quote-parts'
import { countLines } from './transcript-quote-source-lines'
import { endsSelection } from './transcript-selection-end'
import type { TranscriptSelectionHost } from './transcript-selection-input'

/** The chat surface's side of quoting and copying a selection: handed to its lazy chunk. */
export const TRANSCRIPT_SELECTION_HOST: TranscriptSelectionHost = {
  quotablePartSelector: QUOTABLE_PART_SELECTOR,
  registeredQuotablePart,
  countLines,
  endsSelection,
  maxQuoteCharacters: ATTACHMENT.MAX_EXTRACTED_TEXT_CHARS,
  appendContextAttachment: appendContextAttachmentToComposer,
  copyRichText: (text, html) => api.copyRichTextToClipboard(text, html),
  showToast: (message, variant) => useUIStore.getState().showToast(message, variant),
  parseMarkdown: parseMarkdownToHast,
  findNextVisualizationReference: findNextVisualizationReferenceMatch,
}
