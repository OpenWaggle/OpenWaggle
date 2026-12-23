import { describe, expect, it } from 'vitest'
import { NOTE_DETAILS_MAX_LENGTH, NOTE_TEXT_MAX_LENGTH } from '../note'
import { importedNoteDraft, importedNoteKey } from '../note-import-entries'

describe('importedNoteDraft', () => {
  it('keeps a one-line entry as the text, with no details', () => {
    expect(importedNoteDraft({ body: 'Prefers tabs over spaces' })).toEqual({
      text: 'Prefers tabs over spaces',
      shortened: false,
    })
  })

  it('keeps the heading the entry was under as a plain line of details', () => {
    expect(
      importedNoteDraft({ body: 'Prefer short answers.', section: 'Directives' }).details,
    ).toBe('Section: Directives')
  })

  it('takes the first line of a multiline entry and keeps the whole entry in the details', () => {
    const body = 'Deploy steps for staging:\n1. cargo build --release\n2. systemctl restart api'
    expect(importedNoteDraft({ body })).toEqual({
      text: 'Deploy steps for staging:',
      details: body,
      shortened: true,
    })
    expect(importedNoteDraft({ body, section: 'Ops' }).details).toBe(`${body}\n\nSection: Ops`)
  })

  it('shortens a line over the note limit to its first sentence', () => {
    const first = 'Sam works on billing at a payments company.'
    const body = `${first} ${'They review invoices every Friday and like tables. '.repeat(8)}`
    const draft = importedNoteDraft({ body })
    expect(draft.text).toBe(first)
    expect(draft.details).toBe(body.trim())
    expect(draft.shortened).toBe(true)
  })

  it('cuts a sentence over the limit at a word, within the limit', () => {
    const body = `${'word '.repeat(100)}end`
    const draft = importedNoteDraft({ body })
    expect(draft.text.length).toBeLessThanOrEqual(NOTE_TEXT_MAX_LENGTH)
    expect(draft.text.endsWith('word…')).toBe(true)
  })

  it('keeps the details within their limit, the heading line included', () => {
    const body = `First line\n${'x'.repeat(NOTE_DETAILS_MAX_LENGTH * 2)}`
    expect(importedNoteDraft({ body }).details?.length).toBe(NOTE_DETAILS_MAX_LENGTH)
    const draft = importedNoteDraft({ body, section: 'Ops' })
    expect(draft.details?.length).toBeLessThanOrEqual(NOTE_DETAILS_MAX_LENGTH)
    expect(draft.details?.endsWith('…\n\nSection: Ops')).toBe(true)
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
