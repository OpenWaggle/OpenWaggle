import { describe, expect, it } from 'vitest'
import { formatNoteId, isNoteId, NOTE_TEXT_MAX_LENGTH, normalizeNoteText } from '../note'

const RANDOM = new Uint8Array(10).fill(7)

describe('a Note ID', () => {
  it('is n_ and 26 lowercase base32 characters, unique by its random part', () => {
    const id = formatNoteId(Date.UTC(2026, 11, 15), RANDOM)
    expect(id).toMatch(/^n_[0-9a-hjkmnp-tv-z]{26}$/)
    expect(isNoteId(id)).toBe(true)
    expect(formatNoteId(Date.UTC(2026, 11, 15), new Uint8Array(10).fill(8))).not.toBe(id)
  })

  it('sorts by when it was made, so a store lists notes in the order they were saved', () => {
    const earlier = formatNoteId(Date.UTC(2026, 0, 1), new Uint8Array(10).fill(255))
    const later = formatNoteId(Date.UTC(2026, 0, 2), new Uint8Array(10).fill(0))
    expect([later, earlier].sort()).toEqual([earlier, later])
  })

  it.each([['n_short'], ['N_01JABCDEFGHJKMNPQRSTVWXYZ0'], ['../etc/passwd'], ['']])(
    'refuses %j, so a file name built from it stays inside the store',
    (value) => {
      expect(isNoteId(value)).toBe(false)
    },
  )
})

describe('the text of a Note', () => {
  it('is one line: line breaks and runs of spaces become one space', () => {
    expect(normalizeNoteText('  Answers in\n\n Spanish.  ')).toEqual({
      ok: true,
      text: 'Answers in Spanish.',
    })
  })

  it.each([
    ['blank', ' \n '],
    ['too long', 'x'.repeat(NOTE_TEXT_MAX_LENGTH + 1)],
  ])('is refused when %s, with a reason the agent can act on', (_label, raw) => {
    const result = normalizeNoteText(raw)
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.reason.length).toBeGreaterThan(0)
  })
})
