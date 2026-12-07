import { ATTACHMENT } from '@shared/constants/resource-limits'
import { boundedAttachmentText } from '@shared/utils/attachment-text'
import { describe, expect, it } from 'vitest'
import {
  buildTranscriptQuotePayload,
  type TranscriptQuoteExcerpt,
  type TranscriptQuoteLimits,
  transcriptQuoteLimits,
} from '../transcript-quote-payload'

/** The limits the chat surface hands the quote: what the agent reads of an attachment. */
const AGENT_LIMITS = transcriptQuoteLimits(ATTACHMENT.MAX_EXTRACTED_TEXT_CHARS)

function payloadOf(
  excerpts: readonly TranscriptQuoteExcerpt[],
  limits: TranscriptQuoteLimits = AGENT_LIMITS,
) {
  return buildTranscriptQuotePayload(excerpts, limits)
}

function excerpt(overrides: Partial<TranscriptQuoteExcerpt> = {}) {
  const value: TranscriptQuoteExcerpt = {
    kind: 'reply',
    agentName: null,
    model: null,
    sentAt: null,
    source: '- Re-ran the failed job on the existing run (`attempt 2`).',
    highlightedLines: { first: 0, last: 0 },
    highlighted: 'Re-ran the failed job',
    incomplete: false,
    ...overrides,
  }
  return value
}

function sourceOf(xml: string) {
  return /<source [^>]*>([\s\S]*?)<\/source>/u.exec(xml)?.[1]
}

function highlightedOf(xml: string) {
  return /<highlighted [^>]*>([\s\S]*?)<\/highlighted>/u.exec(xml)?.[1]
}

describe('buildTranscriptQuotePayload', () => {
  // The agent reads an attachment's text as the Host keeps it: 12,000 characters, then cut.
  it.each([
    ['plain prose', 'word '],
    ['text that escaping makes longer', '<a & b> '],
  ])('fits the whole quote of a long selection of %s in what the agent reads', (_case, unit) => {
    const line = unit.repeat(20).trim()
    const lines = Array.from({ length: 80 }, () => line)
    const highlighted = lines.slice(0, 50).join(' ')
    const xml =
      payloadOf([
        excerpt({
          source: lines.join('\n'),
          highlightedLines: { first: 0, last: 49 },
          highlighted,
        }),
      ])?.xml ?? ''

    expect(boundedAttachmentText(xml)).toBe(xml)
    expect(xml.endsWith('</excerpt>\n</transcript_context>')).toBe(true)
    expect(xml).toContain('truncated="true"')
    expect(highlightedOf(xml)?.length).toBeGreaterThan(0)
  })

  it('keeps as much of a long highlight as fits, though escaping makes it longer', () => {
    const lines = Array.from(
      { length: 450 },
      (_, index) => `"key_${String(index)}": "value", "on": true,`,
    )
    const xml =
      payloadOf([
        excerpt({
          source: lines.join('\n'),
          highlightedLines: { first: 0, last: 449 },
          highlighted: lines.join('\n'),
        }),
      ])?.xml ?? ''

    expect(boundedAttachmentText(xml)).toBe(xml)
    // Only the closing tags are left after the highlight: no room was given away.
    expect(xml.length).toBeGreaterThan(11_900)
    expect(highlightedOf(xml)?.length).toBeGreaterThan(5_000)
  })

  it('leaves out the last parts of a quote whose tags alone would not fit', () => {
    const parts = Array.from({ length: 60 }, (_, index) =>
      excerpt({ source: `Part ${String(index)}.`, highlighted: `Part ${String(index)}.` }),
    )
    const xml = payloadOf(parts)?.xml ?? ''

    expect(boundedAttachmentText(xml)).toBe(xml)
    expect(xml).toContain('<highlighted truncated="false">Part 0.</highlighted>')
    expect(xml).toMatch(/^<transcript_context [^>]*truncated="true" omitted_excerpts="\d+">/u)
  })

  it('keeps as many parts of a select-all quote as their tags leave room for', () => {
    const parts = Array.from({ length: 400 }, (_, index) =>
      excerpt({ source: 'x'.repeat(4_000), highlighted: `Part ${String(index)}.` }),
    )
    const xml = payloadOf(parts)?.xml ?? ''
    const kept = xml.match(/<excerpt /gu)?.length ?? 0
    const omitted = Number(/omitted_excerpts="(\d+)"/u.exec(xml)?.[1])

    expect(boundedAttachmentText(xml)).toBe(xml)
    expect(kept + omitted).toBe(400)
    // The parts' tags took the room: no source got in, as it would beside too few parts.
    expect([...xml.matchAll(/included_characters="(\d+)"/gu)].map((match) => match[1])).toEqual(
      Array.from({ length: kept }, () => '0'),
    )
  })

  it('keeps the whole highlight and cuts the source first when the quote is too long', () => {
    const lines = Array.from({ length: 700 }, (_, index) => `Line ${String(index)} of the reply.`)
    const xml =
      payloadOf([
        excerpt({
          source: lines.join('\n'),
          highlightedLines: { first: 350, last: 350 },
          highlighted: 'Line 350 of the reply.',
        }),
      ])?.xml ?? ''

    expect(boundedAttachmentText(xml)).toBe(xml)
    expect(highlightedOf(xml)).toBe('Line 350 of the reply.')
    expect(xml).toContain('<highlighted truncated="false">')
    expect(sourceOf(xml)).toContain('Line 350 of the reply.')
  })

  it('cites the agent reply with its whole source block and the highlighted words', () => {
    const payload = payloadOf([
      excerpt({
        agentName: 'Reviewer',
        model: 'anthropic/claude-opus',
        sentAt: new Date('2026-12-07T08:41:12.000Z'),
      }),
    ])

    expect(payload?.name).toBe('Quote · Re-ran the failed job.md')
    expect(payload?.xml).toContain(
      '<excerpt author="assistant" kind="reply" agent="Reviewer" model="anthropic/claude-opus" sent_at="2026-12-07T08:41:12.000Z">',
    )
    expect(sourceOf(payload?.xml ?? '')).toBe(
      '- Re-ran the failed job on the existing run (`attempt 2`).',
    )
    expect(payload?.xml).toContain(
      '<highlighted truncated="false">Re-ran the failed job</highlighted>',
    )
  })

  it('tells the agent the quote is from this conversation and what the message refers to', () => {
    const xml = payloadOf([excerpt()])?.xml ?? ''

    expect(xml.startsWith('<transcript_context version="1" source="transcript_selection"')).toBe(
      true,
    )
    expect(xml).toMatch(/<note>[^<]*earlier in this conversation[^<]*<\/note>/u)
  })

  it('escapes Markdown that looks like markup, so a quote cannot close its envelope', () => {
    const xml =
      payloadOf([excerpt({ source: 'Use `</source>` & <b>', highlighted: '</highlighted>' })])
        ?.xml ?? ''

    expect(sourceOf(xml)).toBe('Use `&lt;/source&gt;` &amp; &lt;b&gt;')
    expect(xml).toContain('>&lt;/highlighted&gt;</highlighted>')
  })

  it('marks reasoning and a block the agent was still writing', () => {
    const xml = payloadOf([excerpt({ kind: 'reasoning', incomplete: true })])?.xml ?? ''

    expect(xml).toContain('<excerpt author="assistant" kind="reasoning" incomplete="true">')
  })

  it('keeps one excerpt per quoted part, in order', () => {
    const xml =
      payloadOf([excerpt({ kind: 'reasoning', source: 'thinking' }), excerpt({ source: 'answer' })])
        ?.xml ?? ''

    expect([...xml.matchAll(/kind="(\w+)"/gu)].map((match) => match[1])).toEqual([
      'reasoning',
      'reply',
    ])
  })

  it('returns nothing when every highlight is blank', () => {
    expect(payloadOf([excerpt({ highlighted: ' \n ' })])).toBeNull()
  })

  it.each([
    [
      'symbols the attachment name refuses',
      '`gate.ts` → labels: ok/ready',
      'Quote · gate.ts labels ok ready.md',
    ],
    [
      'a long highlight, cut at a word',
      'Verified the label the way the gate itself does before the re-run',
      'Quote · Verified the label the way the gate.md',
    ],
    ['a highlight with no letters', '→ / :', 'Quote · selection.md'],
    // A cut at the end of a sentence left `increase..md`.
    [
      'a cut after a full stop',
      'returned labels=perf-budget-increase.\nRe-ran the failed job',
      'Quote · returned labels perf-budget-increase.md',
    ],
  ])('names the chip after the first words, with %s', (_case, highlighted, name) => {
    expect(payloadOf([excerpt({ highlighted })])?.name).toBe(name)
  })

  it('trims a source over the cap around the highlighted lines and says what was cut', () => {
    const lines = Array.from({ length: 9 }, (_, index) => `line ${String(index)}`)
    const payload = payloadOf(
      [excerpt({ source: lines.join('\n'), highlightedLines: { first: 4, last: 4 } })],
      {
        maxSourceCharacters: 20,
        maxSourceBytes: 1_000,
        maxHighlightedCharacters: 100,
        maxXmlCharacters: 100_000,
      },
    )

    // `line 4` and as much as fits evenly around it: three lines of six characters plus newlines.
    expect(sourceOf(payload?.xml ?? '')).toBe('line 3\nline 4\nline 5')
    expect(payload?.xml).toContain(
      '<source format="markdown" truncated="true" original_characters="62" included_characters="20">',
    )
    expect(payload?.xml).toContain(
      '<transcript_context version="1" source="transcript_selection" truncated="true">',
    )
  })

  it('shares the source cap across excerpts', () => {
    const payload = payloadOf([excerpt({ source: 'aaaa\nbbbb' }), excerpt({ source: 'cccc' })], {
      maxSourceCharacters: 9,
      maxSourceBytes: 1_000,
      maxHighlightedCharacters: 100,
      maxXmlCharacters: 100_000,
    })
    const sources = [...(payload?.xml ?? '').matchAll(/<source [^>]*>([\s\S]*?)<\/source>/gu)]

    expect(sources.map((match) => match[1])).toEqual(['aaaa\nbbbb', ''])
  })

  it('cuts highlighted lines that alone exceed the cap, and the highlight only past its own cap', () => {
    const payload = payloadOf(
      [
        excerpt({
          source: 'abcdefghij',
          highlightedLines: { first: 0, last: 0 },
          highlighted: 'abcdefghij',
        }),
      ],
      {
        maxSourceCharacters: 4,
        maxSourceBytes: 1_000,
        maxHighlightedCharacters: 6,
        maxXmlCharacters: 100_000,
      },
    )

    expect(sourceOf(payload?.xml ?? '')).toBe('abcd')
    expect(payload?.xml).toContain('<highlighted truncated="true">abcdef</highlighted>')
  })
})
