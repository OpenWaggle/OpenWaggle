import { describe, expect, it } from 'vitest'
import { formatNoteId, formatPageNoteId, PAGE_NOTE_ID_DIGEST_BYTES } from '../note'
import { NOTE_REPLACES_MAX, normalizeReplacedNoteIds, parseNoteUntil } from '../note-arguments'

const NOW = Date.UTC(2026, 11, 15, 12)

describe('parseNoteUntil', () => {
  it('keeps a note through the whole of a date, in local time', () => {
    expect(parseNoteUntil(' 2026-12-31 ', NOW)).toEqual({
      ok: true,
      value: new Date(2027, 0, 1).getTime(),
    })
  })

  it('takes a date and time as the instant it names', () => {
    expect(parseNoteUntil('2026-12-15T18:00:00+01:00', NOW)).toEqual({
      ok: true,
      value: Date.UTC(2026, 11, 15, 17),
    })
  })

  it.each(['Friday', '31/12/2026', '2026-13-01', '2026-12-15T12:00:00Z', '2026-12-01'])(
    'refuses %s',
    (raw) => {
      expect(parseNoteUntil(raw, NOW).ok).toBe(false)
    },
  )
})

describe('normalizeReplacedNoteIds', () => {
  const id = (fill: number) => formatNoteId(NOW, new Uint8Array(10).fill(fill))

  it('keeps each ID once', () => {
    expect(normalizeReplacedNoteIds([id(1), ` ${id(1)}`, id(2)])).toEqual({
      ok: true,
      value: [id(1), id(2)],
    })
  })

  it("takes a page's ID, so a save naming a vault page reaches the read-only refusal", () => {
    const page = formatPageNoteId(new Uint8Array(PAGE_NOTE_ID_DIGEST_BYTES).fill(7))

    expect(normalizeReplacedNoteIds([page, id(1)])).toEqual({ ok: true, value: [page, id(1)] })
  })

  it('refuses anything that is not a note ID, and too many IDs', () => {
    expect(normalizeReplacedNoteIds(['n_1', '../x']).ok).toBe(false)
    const many = Array.from({ length: NOTE_REPLACES_MAX + 1 }, (_unused, index) => id(index))
    expect(normalizeReplacedNoteIds(many).ok).toBe(false)
  })
})
