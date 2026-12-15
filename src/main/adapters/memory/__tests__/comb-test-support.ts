import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import {
  formatNoteId,
  type Note,
  type NoteScope,
  PERSONAL_NOTES,
} from '../../../domain/memory/note'
import { temporaryTestDirectory } from '../../../test-support/temporary-test-directory'
import { type CombMemoryProviderOptions, createCombMemoryProvider } from '../comb-memory-provider'

export const NOW = Date.UTC(2026, 11, 15, 12)
const DAY_MS = 86_400_000
export const TOMORROW = NOW + DAY_MS
export const YESTERDAY = NOW - DAY_MS

let sequence = 0

/** A note made at a distinct, increasing time, so tests list notes in the order they made them. */
export function testNote(overrides: Partial<Note> = {}) {
  sequence += 1
  const saved: Note = {
    id: formatNoteId(Date.UTC(2026, 11, 15) + sequence, new Uint8Array(10).fill(sequence)),
    environmentId: 'env-home',
    text: 'Answers in Spanish.',
    load: 'always',
    sourceSessionId: 'chat-1',
    createdAt: Date.UTC(2026, 11, 15, 9) + sequence,
    updatedAt: Date.UTC(2026, 11, 15, 9) + sequence,
    generatedBy: 'agent',
    ...overrides,
  }
  return saved
}

/** Comb over a fresh temporary folder, its Personal notes in `personal/`, at the fixed `NOW`. */
export async function testComb(overrides: Partial<CombMemoryProviderOptions> = {}) {
  const root = await temporaryTestDirectory('comb-')
  const folder = path.join(root, 'personal')
  const provider = createCombMemoryProvider({
    personalFolder: folder,
    now: () => NOW,
    ...overrides,
  })
  const save = (note: Note, options: { scope?: NoteScope; replaces?: Note[] } = {}) =>
    Effect.runPromise(
      provider.save({
        scope: options.scope ?? PERSONAL_NOTES,
        note,
        ...(options.replaces ? { replaces: options.replaces.map((old) => old.id) } : {}),
      }),
    )
  return { root, folder, provider, save }
}

/** Every file under `folder`, hidden ones included, with its text. */
export async function folderFiles(folder: string) {
  const entries = await readdir(folder, { withFileTypes: true, recursive: true })
  const files = entries.filter((entry) => entry.isFile())
  return Promise.all(
    files.map(async (entry) => {
      const file = path.join(entry.parentPath, entry.name)
      return { name: path.relative(folder, file), text: await readFile(file, 'utf8') }
    }),
  )
}
