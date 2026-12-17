import { describe, expect, it } from 'vitest'
import {
  TRANSCRIPT_SNIPPET_CHARACTER_LIMIT,
  transcriptMatchSnippet,
} from '../session-transcript-snippet'

describe('transcriptMatchSnippet', () => {
  it('keeps a short message whole, on one line', () => {
    expect(transcriptMatchSnippet('We chose\n\na  bot.', ['bot'])).toBe('We chose a bot.')
  })

  it('cuts a long message around the stretch with the most searched words', () => {
    const before = 'webhook mentioned early. ' + 'Filler words about other things. '.repeat(20)
    const after = ' Filler words about other things.'.repeat(20)
    const snippet = transcriptMatchSnippet(
      `${before}Decision: Discord gets a bot, not a webhook, for releases.${after}`,
      ['discord', 'webhook', 'bot'],
    )

    expect(snippet).toContain('Decision: Discord gets a bot, not a webhook, for releases.')
    expect(snippet.startsWith('… ')).toBe(true)
    expect(snippet.endsWith(' …')).toBe(true)
    expect(snippet.length).toBeLessThanOrEqual(TRANSCRIPT_SNIPPET_CHARACTER_LIMIT + 4)
  })

  it('matches words, not parts of words, and accents as the index folds them', () => {
    const text = `${'Notebooks everywhere. '.repeat(20)}Café notes live here.${' Tail.'.repeat(40)}`
    const snippet = transcriptMatchSnippet(text, ['cafe', 'notes'])
    expect(snippet).toContain('Café notes live here.')
  })

  it('starts at the beginning when no searched word is found', () => {
    const text = 'Opening line. '.repeat(40)
    expect(transcriptMatchSnippet(text, ['absent']).startsWith('Opening line.')).toBe(true)
  })
})
