import { buildTranscriptQuotePayload, transcriptQuoteLimits } from './transcript-quote-payload'
import { transcriptQuoteExcerpts } from './transcript-quote-selection'
import type { TranscriptSelectionHost } from './transcript-selection-input'

/**
 * Adds a transcript selection to the draft as a Transcript quote chip, or returns null when the
 * selection holds nothing of an agent reply or its reasoning.
 */
export async function appendTranscriptQuoteToComposer(range: Range, host: TranscriptSelectionHost) {
  const payload = buildTranscriptQuotePayload(
    transcriptQuoteExcerpts(range, host),
    transcriptQuoteLimits(host.maxQuoteCharacters),
  )
  if (payload === null) return null
  await host.appendContextAttachment({
    text: payload.xml,
    name: payload.name,
    subject: 'the quote',
  })
  return payload
}
