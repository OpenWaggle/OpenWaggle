import { describe, expect, it } from 'vitest'
import {
  alwaysLoadedTokens,
  checkAlwaysLoadedSave,
  selectAlwaysLoaded,
} from '../always-loaded-limit'
import { NoteId } from '../note'

const ID_LENGTH = 'n_0000000001aaaaaaaaaaaaaaaa'.length

/** A note whose opening line, `- [id] text` and its line break, is exactly `characters` long. */
function noteOf(index: number, characters: number) {
  const id = NoteId(`n_${String(index).padStart(10, '0')}aaaaaaaaaaaaaaaa`)
  const framing = '- [] '.length + ID_LENGTH + '\n'.length
  return { id, text: 'x'.repeat(characters - framing) }
}

describe('the always-loaded limit (#622 decision 16)', () => {
  it('counts three characters per token over each note line as the opening renders it', () => {
    expect(alwaysLoadedTokens([noteOf(1, 60), noteOf(2, 61)])).toBe(41)
    expect(alwaysLoadedTokens([])).toBe(0)
  })

  it('loads the pinned notes in order up to the limit and counts the rest', () => {
    const notes = [noteOf(1, 150), noteOf(2, 150), noteOf(3, 40), noteOf(4, 40)]
    // 100 tokens hold the first two lines (300 characters); the third would pass the limit.
    const selection = selectAlwaysLoaded(notes, 100)
    expect(selection.loaded.map((note) => note.id)).toEqual([notes[0]?.id, notes[1]?.id])
    expect(selection.overLimit).toBe(2)
    expect(selectAlwaysLoaded(notes, 800)).toEqual({ loaded: notes, overLimit: 0 })
  })

  it("counts a page's text, and a page too long to load keeps out no note after it", () => {
    const page = {
      ...noteOf(1, 60),
      details: 'x'.repeat(400),
      providerKey: 'ext:obsidian/vault',
      readOnly: true as const,
    }
    const after = noteOf(2, 60)

    // The page's line and break (60), its quoted text (4 + 400) and the line break before it.
    expect(alwaysLoadedTokens([page])).toBe(155)
    expect(selectAlwaysLoaded([page, after], 100)).toEqual({ loaded: [after], overLimit: 1 })
    expect(selectAlwaysLoaded([page, after], 200).overLimit).toBe(0)
    expect(checkAlwaysLoadedSave({ alwaysLoaded: [], note: page, limitTokens: 100 })).toMatchObject(
      { fits: false, neededTokens: 155 },
    )
  })

  it('refuses a save that would take the set past the limit, saying by how much', () => {
    const saved = [noteOf(1, 150), noteOf(2, 110)]
    expect(
      checkAlwaysLoadedSave({ alwaysLoaded: saved, note: noteOf(3, 60), limitTokens: 100 }),
    ).toEqual({ fits: false, currentTokens: 87, neededTokens: 107, limitTokens: 100 })
    expect(
      checkAlwaysLoadedSave({ alwaysLoaded: saved, note: noteOf(3, 40), limitTokens: 100 }),
    ).toEqual({ fits: true })
  })

  it('makes room for a note by the notes it replaces and by its own earlier text', () => {
    const second = noteOf(2, 110)
    const saved = [noteOf(1, 150), second]
    expect(
      checkAlwaysLoadedSave({ alwaysLoaded: saved, note: noteOf(2, 150), limitTokens: 100 }),
    ).toEqual({ fits: true })
    expect(
      checkAlwaysLoadedSave({
        alwaysLoaded: saved,
        note: noteOf(3, 150),
        replaces: [second.id],
        limitTokens: 100,
      }),
    ).toEqual({ fits: true })
  })
})
