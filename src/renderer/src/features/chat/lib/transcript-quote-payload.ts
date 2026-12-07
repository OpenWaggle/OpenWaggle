import {
  escapeXml,
  limitText,
  normalizeSelectedText,
  normalizeSingleLineMetadata,
  textMetrics,
} from '@/shared/lib/bounded-xml-text'

/** What part of an assistant message a Transcript quote cites. */
export type TranscriptQuoteKind = 'reply' | 'reasoning'

/** One quoted part of an assistant message: the whole source blocks and the exact highlight. */
export interface TranscriptQuoteExcerpt {
  readonly kind: TranscriptQuoteKind
  /** The Waggle agent that wrote it, when another agent did. */
  readonly agentName: string | null
  readonly model: string | null
  readonly sentAt: Date | null
  /** The agent's Markdown for every block the highlight touches. */
  readonly source: string
  /** The lines of `source` (0-based, inclusive) the highlight covers; trimming keeps them first. */
  readonly highlightedLines: { readonly first: number; readonly last: number }
  /** The highlighted words as the transcript shows them. */
  readonly highlighted: string
  /** The block was still being written when it was quoted. */
  readonly incomplete: boolean
}

export interface TranscriptQuoteLimits {
  readonly maxSourceCharacters: number
  readonly maxSourceBytes: number
  readonly maxHighlightedCharacters: number
  /** The whole XML, escaping included: what the agent reads of an attachment. */
  readonly maxXmlCharacters: number
}

const MAX_SOURCE_CHARACTERS = 16_384
const MAX_SOURCE_BYTES = 32_768
const MAX_HIGHLIGHTED_CHARACTERS = 16_384

/**
 * The terminal context's budget for the agent's source, across a quote's excerpts: 16,384
 * characters and 32 KiB of UTF-8, whichever comes first. The highlight is capped by characters
 * only. The whole quote must also fit the text the Host keeps of an attachment, which the agent
 * reads; past it, later excerpts are left out (`omitted_excerpts`) when their tags alone do not
 * fit, then the source is cut further, then the highlight.
 */
export function transcriptQuoteLimits(maxXmlCharacters: number) {
  const limits: TranscriptQuoteLimits = {
    maxSourceCharacters: MAX_SOURCE_CHARACTERS,
    maxSourceBytes: MAX_SOURCE_BYTES,
    maxHighlightedCharacters: MAX_HIGHLIGHTED_CHARACTERS,
    maxXmlCharacters,
  }
  return limits
}

/** A binary search splits what is left in two. */
const HALVES = 2
const NAME_PREFIX = 'Quote · '
const NAME_FALLBACK = 'selection'
const NAME_EXTENSION = '.md'
const NAME_WORDS_MAX_CHARACTERS = 40
/** A word cut shorter than this keeps the hard cut instead. */
const NAME_MIN_WORD_CUT = 12
const NOTE =
  'The user quoted this from earlier in this conversation. Their message refers to the highlighted part.'

interface Budget {
  characters: number
  bytes: number
}

interface TrimmedSource {
  readonly text: string
  readonly truncated: boolean
}

function fitsBudget(text: string, budget: Budget) {
  const metrics = textMetrics(text)
  return metrics.characters <= budget.characters && metrics.bytes <= budget.bytes
}

/**
 * The highlighted lines, then as many lines as fit evenly before and after them. Lines that alone
 * exceed the budget keep their beginning.
 */
function trimAroundHighlight(
  source: string,
  lines: TranscriptQuoteExcerpt['highlightedLines'],
  budget: Budget,
) {
  if (fitsBudget(source, budget)) return { text: source, truncated: false }
  const all = source.split('\n')
  const last = Math.min(Math.max(lines.last, 0), all.length - 1)
  let low = Math.min(Math.max(lines.first, 0), last)
  let high = last
  const focus = all.slice(low, high + 1).join('\n')
  if (!fitsBudget(focus, budget)) {
    const cut = limitText(focus, budget.characters, budget.bytes)
    const trimmed: TrimmedSource = { text: cut.text, truncated: true }
    return trimmed
  }
  let before = low > 0
  let after = high < all.length - 1
  while (before || after) {
    if (before) {
      before = fitsBudget(all.slice(low - 1, high + 1).join('\n'), budget)
      if (before) low -= 1
      before = before && low > 0
    }
    if (after) {
      const next = high + 1
      after = fitsBudget(all.slice(low, next + 1).join('\n'), budget)
      if (after) high = next
      after = after && high < all.length - 1
    }
  }
  const trimmed: TrimmedSource = { text: all.slice(low, high + 1).join('\n'), truncated: true }
  return trimmed
}

function chipName(highlighted: string) {
  let name = highlighted.replace(/[^\p{L}\p{N}_. ·-]+/gu, ' ').replace(/\s+/gu, ' ')
  if (name.length > NAME_WORDS_MAX_CHARACTERS) {
    const cut = name.slice(0, NAME_WORDS_MAX_CHARACTERS)
    const lastSpace = cut.lastIndexOf(' ')
    name = lastSpace >= NAME_MIN_WORD_CUT ? cut.slice(0, lastSpace) : cut
  }
  // No space or dot next to the prefix or the extension: `increase..md` reads as a typo.
  name = name.replace(/^[\s.]+|[\s.]+$/gu, '')
  return `${NAME_PREFIX}${/[\p{L}\p{N}]/u.test(name) ? name : NAME_FALLBACK}${NAME_EXTENSION}`
}

function excerptAttributes(excerpt: TranscriptQuoteExcerpt) {
  const attributes = [`author="assistant"`, `kind="${excerpt.kind}"`]
  if (excerpt.agentName !== null) {
    attributes.push(`agent="${escapeXml(normalizeSingleLineMetadata(excerpt.agentName))}"`)
  }
  if (excerpt.model !== null) {
    attributes.push(`model="${escapeXml(normalizeSingleLineMetadata(excerpt.model))}"`)
  }
  if (excerpt.sentAt !== null && !Number.isNaN(excerpt.sentAt.getTime())) {
    attributes.push(`sent_at="${excerpt.sentAt.toISOString()}"`)
  }
  if (excerpt.incomplete) attributes.push('incomplete="true"')
  return attributes.join(' ')
}

type QuotedExcerpt = TranscriptQuoteExcerpt

/**
 * The quote's XML within the source and highlight budgets, shared across every excerpt.
 * `omitted` excerpts after these were left out.
 */
function serializeQuote(
  quoted: readonly QuotedExcerpt[],
  limits: TranscriptQuoteLimits,
  omitted: number,
) {
  const sourceBudget: Budget = {
    characters: limits.maxSourceCharacters,
    bytes: limits.maxSourceBytes,
  }
  let highlightedBudget = limits.maxHighlightedCharacters
  let truncated = omitted > 0
  const body = quoted.map((excerpt) => {
    const source = trimAroundHighlight(excerpt.source, excerpt.highlightedLines, sourceBudget)
    const sourceMetrics = textMetrics(source.text)
    sourceBudget.characters -= sourceMetrics.characters
    sourceBudget.bytes -= sourceMetrics.bytes
    const highlighted = limitText(excerpt.highlighted, highlightedBudget, Number.MAX_SAFE_INTEGER)
    highlightedBudget -= highlighted.characters
    truncated ||= source.truncated || highlighted.truncated
    return [
      `<excerpt ${excerptAttributes(excerpt)}>`,
      `<source format="markdown" truncated="${String(source.truncated)}" original_characters="${String(textMetrics(excerpt.source).characters)}" included_characters="${String(sourceMetrics.characters)}">${escapeXml(source.text)}</source>`,
      `<highlighted truncated="${String(highlighted.truncated)}">${escapeXml(highlighted.text)}</highlighted>`,
      '</excerpt>',
    ].join('\n')
  })

  const omittedAttribute = omitted > 0 ? ` omitted_excerpts="${String(omitted)}"` : ''
  return [
    `<transcript_context version="1" source="transcript_selection" truncated="${String(truncated)}"${omittedAttribute}>`,
    `<note>${NOTE}</note>`,
    ...body,
    '</transcript_context>',
  ].join('\n')
}

/**
 * The largest cap from 0 to `maximum` that `fits`, which holds for 0. A search: where a larger cap
 * fits again after a smaller one did not (whole lines shared across excerpts), it may stop short,
 * never past what fits.
 */
function largestFitting(maximum: number, fits: (cap: number) => boolean) {
  let low = 0
  let high = maximum
  while (low < high) {
    // Rounded up, so a fitting middle always moves `low` on.
    const middle = low + Math.ceil((high - low) / HALVES)
    if (fits(middle)) low = middle
    else high = middle - 1
  }
  return low
}

function totalCharacters(texts: readonly string[]) {
  return texts.reduce((total, text) => total + textMetrics(text).characters, 0)
}

/**
 * The quote's XML within `maxXmlCharacters`, which escaping makes longer than the text it holds.
 * Past it, later excerpts whose tags alone do not fit are left out; then the source is cut, and the
 * highlight once no source is left, each to the most that fits. Each is a binary search, so a few
 * dozen serializations however many parts or how close to the cap.
 */
function fittedQuote(quoted: readonly QuotedExcerpt[], limits: TranscriptQuoteLimits) {
  const fits = (xml: string) => xml.length <= limits.maxXmlCharacters
  const full = serializeQuote(quoted, limits, 0)
  if (fits(full)) return full
  const smallest = (count: number) =>
    serializeQuote(
      quoted.slice(0, count),
      { ...limits, maxSourceCharacters: 0, maxHighlightedCharacters: 1 },
      quoted.length - count,
    )
  // The tags alone grow with every part kept; the first part is always kept.
  const keptCount = Math.max(
    1,
    largestFitting(quoted.length, (count) => count <= 1 || fits(smallest(count))),
  )
  const kept = quoted.slice(0, keptCount)
  const at = (source: number, highlighted: number) =>
    serializeQuote(
      kept,
      { ...limits, maxSourceCharacters: source, maxHighlightedCharacters: highlighted },
      quoted.length - kept.length,
    )
  const highlightMax = Math.min(
    limits.maxHighlightedCharacters,
    totalCharacters(kept.map((excerpt) => excerpt.highlighted)),
  )
  if (fits(at(0, highlightMax))) {
    const sourceMax = Math.min(
      limits.maxSourceCharacters,
      totalCharacters(kept.map((excerpt) => excerpt.source)),
    )
    return at(
      largestFitting(sourceMax, (source) => fits(at(source, highlightMax))),
      highlightMax,
    )
  }
  return at(
    0,
    largestFitting(highlightMax, (highlighted) => fits(at(0, highlighted))),
  )
}

/**
 * Serializes a Transcript quote as one XML attachment. The source and highlight budgets apply
 * across every excerpt, so a quote over several messages cannot bypass them.
 */
export function buildTranscriptQuotePayload(
  excerpts: readonly TranscriptQuoteExcerpt[],
  limits: TranscriptQuoteLimits,
) {
  const quoted = excerpts.flatMap((excerpt) => {
    const highlighted = normalizeSelectedText(excerpt.highlighted).trim()
    return highlighted.length === 0
      ? []
      : [{ ...excerpt, highlighted, source: normalizeSelectedText(excerpt.source) }]
  })
  const first = quoted[0]
  if (first === undefined) return null
  return { xml: fittedQuote(quoted, limits), name: chipName(first.highlighted) }
}
