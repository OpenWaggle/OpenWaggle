import type { SessionSavedNote } from '@shared/types/memory'
import { describe, expect, it } from 'vitest'
import {
  deleteSavedNotesLabel,
  savedNotesStaySentence,
  searchForgetsSentence,
} from '../session-deletion-copy'

function saved(scope: SessionSavedNote['scope']) {
  const note: SessionSavedNote = { sessionId: 's', noteId: `n_${scope}`, scope, text: 'A note.' }
  return note
}

describe('what a delete confirmation says about notes and searches (Memory)', () => {
  it('names a Chat, a Session in a project, or several', () => {
    expect(searchForgetsSentence('chat')).toBe(
      "The agent won't find this chat in searches anymore.",
    )
    expect(searchForgetsSentence('session')).toBe(
      "The agent won't find this session in searches anymore.",
    )
    expect(searchForgetsSentence('several')).toBe(
      "The agent won't find these sessions in searches anymore.",
    )
  })

  it('counts the notes the checkbox deletes', () => {
    expect(deleteSavedNotesLabel(2, 'chat')).toBe('Also delete the 2 notes this chat saved')
    expect(deleteSavedNotesLabel(1, 'session')).toBe('Also delete the note this session saved')
    expect(deleteSavedNotesLabel(1200, 'several')).toBe(
      'Also delete the 1,200 notes these sessions saved',
    )
  })

  it('says where unticked notes stay', () => {
    expect(savedNotesStaySentence([saved('personal')])).toBe(
      'Otherwise it stays in your Personal notes.',
    )
    expect(savedNotesStaySentence([saved('project'), saved('project')])).toBe(
      'Otherwise they stay in Project notes.',
    )
    expect(savedNotesStaySentence([saved('personal'), saved('project')])).toBe(
      'Otherwise they stay in your notes.',
    )
  })
})
