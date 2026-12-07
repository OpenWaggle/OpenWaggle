import { appendContextAttachmentToComposer } from '@/features/composer/lib'
import { buildTranscriptQuotePayload } from './transcript-quote-payload'
import { transcriptQuoteExcerpts } from './transcript-quote-selection'

/**
 * Adds a transcript selection to the draft as a Transcript quote chip, or returns null when the
 * selection holds nothing of an agent reply or its reasoning.
 */
export async function appendTranscriptQuoteToComposer(range: Range) {
  const payload = buildTranscriptQuotePayload(transcriptQuoteExcerpts(range))
  if (payload === null) return null
  await appendContextAttachmentToComposer({
    text: payload.xml,
    name: payload.name,
    subject: 'the quote',
  })
  return payload
}
