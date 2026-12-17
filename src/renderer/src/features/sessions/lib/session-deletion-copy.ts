import type { SessionSavedNote } from '@shared/types/memory'

/**
 * What a delete confirmation deletes, as its sentences name it: one Chat, one Session in a
 * project (a Chat moved to a project included), or several Sessions at once (#622 decision 20).
 */
export type DeletedSessionsSubject = 'chat' | 'session' | 'several'

function subjectPhrase(subject: DeletedSessionsSubject) {
  if (subject === 'chat') return 'this chat'
  if (subject === 'session') return 'this session'
  return 'these sessions'
}

/**
 * Deleting a Session removes its history from the agent's searches on purpose (#622 decision 20),
 * so every delete confirmation says so.
 */
export function searchForgetsSentence(subject: DeletedSessionsSubject) {
  return `The agent won't find ${subjectPhrase(subject)} in searches anymore.`
}

/** The checkbox that deletes the notes too, off by default (#622 decision 9). */
export function deleteSavedNotesLabel(count: number, subject: DeletedSessionsSubject) {
  const notes = count === 1 ? 'the note' : `the ${count.toLocaleString('en-US')} notes`
  return `Also delete ${notes} ${subjectPhrase(subject)} saved`
}

/** Where the notes stay when the checkbox is left off: the set, or sets, they are in. */
export function savedNotesStaySentence(notes: readonly SessionSavedNote[]) {
  const scopes = new Set(notes.map((note) => note.scope))
  let place = 'your notes'
  if (scopes.size === 1) place = scopes.has('personal') ? 'your Personal notes' : 'Project notes'
  return notes.length === 1 ? `Otherwise it stays in ${place}.` : `Otherwise they stay in ${place}.`
}

/** What the person hears when the Sessions went but their notes could not all be deleted. */
export function savedNotesKeptNotice(failure: string, sessionCount = 1) {
  return `Deleted, but kept some of ${sessionCount === 1 ? 'its' : 'their'} notes: ${failure}`
}
