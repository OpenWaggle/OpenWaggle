import type { TranscriptQuoteKind } from './transcript-quote-payload'

/** Who wrote a quotable part of an assistant message, and when. */
export interface TranscriptQuotablePart {
  readonly kind: TranscriptQuoteKind
  /** The Waggle agent that wrote it, when another agent did. */
  readonly agentName: string | null
  readonly model: string | null
  readonly sentAt: Date | null
}

/** A rendered part's Markdown, as the transcript shows it now. */
export interface RegisteredQuotablePart extends TranscriptQuotablePart {
  readonly text: string
  readonly streaming: boolean
}

/** Marks the element that holds one quotable message part. */
export const QUOTABLE_PART_ATTRIBUTE = 'data-transcript-quote-part'
export const QUOTABLE_PART_SELECTOR = `[${QUOTABLE_PART_ATTRIBUTE}]`

/*
 * Keyed by the part's element, so the selection code reads the Markdown the element rendered
 * without a lookup through the transcript's rows or the live-stream store.
 */
const registeredParts = new WeakMap<Element, RegisteredQuotablePart>()

/** Registers a part's element and returns the cleanup a React ref callback hands back. */
export function registerQuotablePart(element: Element, part: RegisteredQuotablePart) {
  registeredParts.set(element, part)
  return () => {
    if (registeredParts.get(element) === part) registeredParts.delete(element)
  }
}

export function registeredQuotablePart(element: Element) {
  return registeredParts.get(element) ?? null
}
