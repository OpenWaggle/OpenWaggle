import type { NextVisualizationReferenceMatch } from '@shared/utils/inline-visualization'
import type { Root } from 'hast'
import type { ContextAttachment } from '@/features/composer/lib'
import type { RegisteredQuotablePart } from './transcript-quote-parts'

/**
 * What the transcript's selection actions take from the chat surface as values instead of
 * importing it, as the prompt rail does (ADR 0075).
 *
 * Quoting and copying a selection is a lazy chunk. A module it imports that the chat surface also
 * loads leaves the chat surface's chunk for a chunk of its own, one more request before a chat is
 * ready: six to eight of them, when the toolbar first imported what it needed. So the chunk's
 * files import types from the chat surface and nothing else, which
 * `scripts/__tests__/renderer-transcript-selection-chunk-imports.unit.test.ts` checks.
 */
export interface TranscriptSelectionHost {
  /** Matches the element holding one quotable message part. */
  readonly quotablePartSelector: string
  readonly registeredQuotablePart: (element: Element) => RegisteredQuotablePart | null
  readonly countLines: (text: string) => number
  /** Whether a mouse or key release ends a selection the toolbar shows for. */
  readonly endsSelection: (event: Event) => boolean
  /** The text the Host keeps of an attachment, which the agent reads: the quote must fit it. */
  readonly maxQuoteCharacters: number
  readonly appendContextAttachment: (attachment: ContextAttachment) => Promise<unknown>
  readonly copyRichText: (text: string, html: string) => void
  readonly showToast: (message: string, variant: 'success' | 'error') => void
  /** Markdown → sanitized HAST, as the transcript renders settled text. */
  readonly parseMarkdown: (markdown: string) => Root
  readonly findNextVisualizationReference: (
    markdown: string,
    from: number,
  ) => NextVisualizationReferenceMatch | null
}
