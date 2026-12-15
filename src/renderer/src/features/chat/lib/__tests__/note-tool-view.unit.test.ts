import { SAVE_NOTE_TOOL_NAME, SEARCH_NOTES_TOOL_NAME } from '@shared/constants/memory'
import type { NoteRecord, SaveNoteToolDetails } from '@shared/types/memory'
import { describe, expect, it } from 'vitest'
import {
  declinedNoteHeading,
  isNoteChangeCall,
  noteChangeHeading,
  noteChangeSummary,
  noteChangeTags,
  noteToolView,
} from '../note-tool-view'

function note(id: string, text: string) {
  const record: NoteRecord = {
    id,
    environmentId: 'local',
    text,
    load: 'always',
    createdAt: 1,
    updatedAt: 1,
    generatedBy: 'agent',
  }
  return record
}

const SAVED: SaveNoteToolDetails = {
  kind: 'saved',
  scope: 'personal',
  noteId: 'n_new',
  text: 'Answers in Spanish',
  load: 'always',
}

function result(details: unknown, state = 'output-available') {
  return { content: { content: [{ type: 'text', text: 'ok' }], details }, state }
}

describe('noteToolView', () => {
  it('reads a save from the details its result recorded', () => {
    expect(noteToolView(SAVE_NOTE_TOOL_NAME, result(SAVED))).toEqual({
      kind: 'change',
      change: SAVED,
    })
  })

  it('reads a declined save or removal apart from a change, since it has nothing to undo', () => {
    const declined = {
      kind: 'declined',
      change: 'save',
      scope: 'personal',
      text: 'Booking QX7K2P',
    } as const
    const view = noteToolView(SAVE_NOTE_TOOL_NAME, result(declined))
    expect(view).toEqual({ kind: 'declined', declined })
    expect(declinedNoteHeading(declined)).toBe('Not saved')
    expect(declinedNoteHeading({ ...declined, change: 'remove', noteIds: ['n_1'] })).toBe(
      'Not removed',
    )
  })

  it('reads a search with the notes it found', () => {
    const search = {
      kind: 'searched',
      query: 'tax spreadsheet',
      notes: [{ scope: 'personal', noteId: 'n_1', text: 'In Documents/2026', load: 'on-demand' }],
    }
    expect(noteToolView(SEARCH_NOTES_TOOL_NAME, result(search))).toEqual({ kind: 'search', search })
  })

  it.each([
    ['no result yet', undefined],
    ['a running call', result(SAVED, 'partial')],
    ['a failed save', { ...result(SAVED), error: 'Memory is unavailable' }],
    ['a result without details', result(undefined)],
  ])('is a plain tool row for %s', (_label, payload) => {
    expect(noteToolView(SAVE_NOTE_TOOL_NAME, payload)).toBeNull()
  })
})

describe('note change wording', () => {
  it('says what a save, a correction and a removal did', () => {
    const correction: SaveNoteToolDetails = {
      ...SAVED,
      replaced: [note('n_old', 'Answers in English')],
    }
    const removal: SaveNoteToolDetails = {
      kind: 'removed',
      scope: 'personal',
      notes: [note('n_1', 'Uses metric units'), note('n_2', 'Lives in Lisbon')],
    }

    expect([noteChangeHeading(SAVED), noteChangeSummary(SAVED)]).toEqual([
      'Saved to Personal notes',
      { before: null, after: 'Answers in Spanish' },
    ])
    expect([noteChangeHeading(correction), noteChangeSummary(correction)]).toEqual([
      'Updated in Personal notes',
      { before: 'Answers in English', after: 'Answers in Spanish' },
    ])
    expect([noteChangeHeading(removal), noteChangeSummary(removal)]).toEqual([
      'Removed from Personal notes',
      { before: null, after: 'Uses metric units · Lives in Lisbon' },
    ])
  })

  it('tags a save the user approved or edited, and the secrets removed by count only', () => {
    expect(noteChangeTags(SAVED)).toEqual([])
    expect(noteChangeTags({ ...SAVED, confirmedByUser: true })).toEqual(['approved by you'])
    expect(
      noteChangeTags({
        ...SAVED,
        confirmedByUser: true,
        editedByUser: true,
        removedSecrets: ['api-key'],
      }),
    ).toEqual(['edited by you', '1 secret removed'])
    expect(noteChangeTags({ ...SAVED, removedSecrets: ['jwt', 'github-token'] })).toEqual([
      '2 secrets removed',
    ])
  })

  it('keeps only save_note calls in sight of a folded turn', () => {
    expect(isNoteChangeCall({ type: 'tool-call', name: SAVE_NOTE_TOOL_NAME })).toBe(true)
    expect(isNoteChangeCall({ type: 'tool-call', name: SEARCH_NOTES_TOOL_NAME })).toBe(false)
    expect(isNoteChangeCall({ type: 'text' })).toBe(false)
  })
})
