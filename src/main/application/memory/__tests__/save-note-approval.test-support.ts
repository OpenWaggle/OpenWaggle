import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import { createCombMemoryProvider } from '../../../adapters/memory/comb-memory-provider'
import type { OwnNoteWrite } from '../../../domain/memory/note-changes'
import { type Note, type NoteId, PERSONAL_NOTES } from '../../../domain/memory/note'
import { temporaryTestDirectory } from '../../../test-support/temporary-test-directory'
import type { NoteMutation, NoteMutationDecision } from '../note-mutation-approval'
import { createSaveNoteTool } from '../save-note-tool'

export const NOW = Date.UTC(2026, 11, 15, 12)
export const API_KEY = 'sk-A1b2C3d4E5f6G7h8I9j0K1l2'
/** Tokens: room for one long note, not two. */
const LIMIT = 150

/** save_note over Comb with an approval that records what it was asked and answers `answers`. */
export async function harness(
  answers: readonly NoteMutationDecision[] = [],
  options: { readonly answeredAt?: number } = {},
) {
  let clock = NOW
  const folder = path.join(await temporaryTestDirectory('save-note-approval-'), 'personal')
  const provider = createCombMemoryProvider({ personalFolder: folder, now: () => NOW })
  const asked: NoteMutation[] = []
  const written: OwnNoteWrite[] = []
  let answered = 0
  /** Runs once while the card waits, before the user's answer arrives. */
  let whileAsking: (() => Promise<unknown>) | undefined
  const tool = createSaveNoteTool({
    scope: PERSONAL_NOTES,
    sourceSessionId: 'chat-1',
    provider,
    environment: { current: () => Effect.succeed('env-home') },
    alwaysLoadedLimit: LIMIT,
    approval: {
      decide: async (mutation) => {
        asked.push(mutation)
        const answer = answers[answered] ?? { kind: 'go-ahead' }
        answered += 1
        const waiting = whileAsking
        whileAsking = undefined
        await waiting?.()
        if (options.answeredAt !== undefined) clock = options.answeredAt
        return answer
      },
    },
    onWritten: (write) => Effect.sync(() => void written.push(write)),
    now: () => clock,
  })
  const notes = async () =>
    (await Effect.runPromise(provider.list({ scope: PERSONAL_NOTES, expiry: 'all' }))).notes
  const folderText = async () => {
    const names = await readdir(folder).catch(() => [])
    const texts = await Promise.all(names.map((name) => readFile(path.join(folder, name), 'utf8')))
    return texts.join('\n')
  }
  const onceWhileAsking = (run: () => Promise<unknown>) => {
    whileAsking = run
  }
  /** Writes straight to the notes, as another Session or Settings would. */
  const saveDirectly = (note: Note) =>
    Effect.runPromise(provider.save({ scope: PERSONAL_NOTES, note }))
  const deleteDirectly = (noteId: NoteId) =>
    Effect.runPromise(provider.delete({ scope: PERSONAL_NOTES, ids: [noteId] }))
  return {
    tool,
    asked,
    written,
    notes,
    folderText,
    onceWhileAsking,
    saveDirectly,
    deleteDirectly,
  }
}
