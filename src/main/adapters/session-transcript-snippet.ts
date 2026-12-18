import { tokenizeSessionTranscriptTerms } from '../services/session-transcript-term-tokenizer'

/** About two lines of text: enough to tell what a message said about the words searched for. */
export const TRANSCRIPT_SNIPPET_CHARACTER_LIMIT = 240
/** Context kept before the first matched word, so the snippet does not start mid-thought. */
const LEADING_CONTEXT_CHARACTERS = 40
/** A message longer than this is not scanned past it for matched words. */
const SCANNED_TOKEN_LIMIT = 20_000
const WORD_PATTERN = /[\p{L}\p{N}\p{Co}]+/gu
const WHITESPACE_PATTERN = /\s+/gu

interface WordHit {
  readonly start: number
  readonly end: number
  readonly term: string
}

function wordHits(text: string, terms: ReadonlySet<string>) {
  const hits: WordHit[] = []
  let scanned = 0
  for (const match of text.matchAll(WORD_PATTERN)) {
    scanned += 1
    if (scanned > SCANNED_TOKEN_LIMIT) break
    const term = tokenizeSessionTranscriptTerms(match[0])[0]
    if (term !== undefined && terms.has(term)) {
      hits.push({ start: match.index, end: match.index + match[0].length, term })
    }
  }
  return hits
}

/**
 * Where the window that holds the most distinct searched words within the snippet length starts,
 * and how long it is; the earliest such window when several tie.
 */
function densestWindow(hits: readonly WordHit[]) {
  const counts = new Map<string, number>()
  let best = { first: 0, last: 0, distinct: 0 }
  let first = 0
  for (const [last, hit] of hits.entries()) {
    counts.set(hit.term, (counts.get(hit.term) ?? 0) + 1)
    while (hit.end - (hits[first]?.start ?? hit.start) > TRANSCRIPT_SNIPPET_CHARACTER_LIMIT) {
      const leaving = hits[first]
      first += 1
      if (!leaving) break
      const remaining = (counts.get(leaving.term) ?? 1) - 1
      if (remaining === 0) counts.delete(leaving.term)
      else counts.set(leaving.term, remaining)
    }
    if (counts.size > best.distinct) best = { first, last, distinct: counts.size }
  }
  const start = hits[best.first]?.start ?? 0
  return { start, length: (hits[best.last]?.end ?? start) - start }
}

/** Moves a cut back to the space before it, so the snippet starts and ends on whole words. */
function wordBoundary(text: string, index: number, direction: 'start' | 'end') {
  if (index <= 0 || index >= text.length) return Math.max(0, Math.min(index, text.length))
  const space =
    direction === 'start' ? text.lastIndexOf(' ', index) : text.lastIndexOf(' ', index - 1)
  return space > 0 && index - space < LEADING_CONTEXT_CHARACTERS ? space : index
}

/**
 * A snippet of one transcript message around the words a search matched: the stretch with the
 * most distinct searched words, with a little context before it, on one line.
 */
export function transcriptMatchSnippet(text: string, searchedTerms: readonly string[]) {
  const flat = text.replace(WHITESPACE_PATTERN, ' ').trim()
  if (flat.length <= TRANSCRIPT_SNIPPET_CHARACTER_LIMIT) return flat
  const hits = wordHits(flat, new Set(searchedTerms))
  const window = hits.length > 0 ? densestWindow(hits) : { start: 0, length: 0 }
  const lead = Math.min(
    LEADING_CONTEXT_CHARACTERS,
    Math.max(0, TRANSCRIPT_SNIPPET_CHARACTER_LIMIT - window.length),
  )
  const start = wordBoundary(flat, Math.max(0, window.start - lead), 'start')
  const end = wordBoundary(
    flat,
    Math.min(flat.length, start + TRANSCRIPT_SNIPPET_CHARACTER_LIMIT),
    'end',
  )
  const body = flat.slice(start, end).trim()
  return `${start > 0 ? '… ' : ''}${body}${end < flat.length ? ' …' : ''}`
}
