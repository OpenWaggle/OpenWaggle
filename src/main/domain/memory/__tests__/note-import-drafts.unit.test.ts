import { describe, expect, it } from 'vitest'
import { NOTE_DETAILS_MAX_LENGTH, NOTE_TEXT_MAX_LENGTH } from '../note'
import { importedNoteDraft, importedNoteKey } from '../note-import-drafts'

const ORIGIN = 'Hermes MEMORY.md'

describe('importedNoteDraft', () => {
  it('keeps a one-line entry as the text, with where it came from in the details', () => {
    expect(importedNoteDraft({ body: 'Prefers tabs over spaces' }, ORIGIN)).toEqual({
      text: 'Prefers tabs over spaces',
      details: 'Imported from Hermes MEMORY.md.',
      shortened: false,
    })
  })

  it('names the heading the entry was under', () => {
    expect(
      importedNoteDraft(
        { body: 'Prefer short answers.', section: 'Directives' },
        'OpenClaw USER.md',
      ).details,
    ).toBe('Imported from OpenClaw USER.md, under “Directives”.')
  })

  it('takes the first line of a multiline entry and keeps the whole entry in the details', () => {
    const body = 'Deploy steps for staging:\n1. cargo build --release\n2. systemctl restart api'
    expect(importedNoteDraft({ body }, ORIGIN)).toEqual({
      text: 'Deploy steps for staging:',
      details: `${body}\n\nImported from Hermes MEMORY.md.`,
      shortened: true,
    })
  })

  it('shortens a line over the note limit to its first sentence', () => {
    const first = 'Sam works on billing at a payments company.'
    const body = `${first} ${'They review invoices every Friday and like tables. '.repeat(8)}`
    const draft = importedNoteDraft({ body }, ORIGIN)
    expect(draft.text).toBe(first)
    expect(draft.details?.startsWith(body.trim())).toBe(true)
    expect(draft.shortened).toBe(true)
  })

  it('cuts a sentence over the limit at a word, within the limit', () => {
    const body = `${'word '.repeat(100)}end`
    const draft = importedNoteDraft({ body }, ORIGIN)
    expect(draft.text.length).toBeLessThanOrEqual(NOTE_TEXT_MAX_LENGTH)
    expect(draft.text.endsWith('word…')).toBe(true)
  })

  it('keeps the details within their limit and still says where they came from', () => {
    const body = `First line\n${'x'.repeat(NOTE_DETAILS_MAX_LENGTH * 2)}`
    const draft = importedNoteDraft({ body }, ORIGIN)
    expect(draft.details?.length).toBeLessThanOrEqual(NOTE_DETAILS_MAX_LENGTH)
    expect(draft.details?.endsWith('…\n\nImported from Hermes MEMORY.md.')).toBe(true)
  })
})

describe('importedNoteKey', () => {
  it.each([
    ['case and spacing', 'Prefers  Tabs\nover spaces', 'prefers tabs over spaces'],
    ['a closing full stop', 'Prefers tabs over spaces.', 'prefers tabs over spaces'],
    ['curly quotes', 'Sam’s “main” laptop', `sam's "main" laptop`],
    ['compatibility characters', 'ﬁle names', 'file names'],
  ])('ignores %s', (_case, text, key) => {
    expect(importedNoteKey(text)).toBe(key)
  })
})
