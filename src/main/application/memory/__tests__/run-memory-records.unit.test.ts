import path from 'node:path'
import { SessionId } from '@shared/types/brand'
import type { NoteToolDetails } from '@shared/types/memory'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'
import { createCombMemoryProvider } from '../../../adapters/memory/comb-memory-provider'
import { createFileMemoryActivityLog } from '../../../adapters/memory/file-memory-activity-log'
import { createFileReplacedNotesStore } from '../../../adapters/memory/file-replaced-notes-store'
import { temporaryTestDirectory } from '../../../test-support/temporary-test-directory'
import { prepareRunMemory } from '../run-memory'

function savedId(details: NoteToolDetails | null) {
  if (details?.kind !== 'saved') throw new Error('Expected a saved note')
  return details.noteId
}

describe("what a Chat Run's saves record besides the notes (#622)", () => {
  it('counts a save the user edited and approved, and records what a correction replaced', async () => {
    const root = await temporaryTestDirectory('run-memory-records-')
    const activity = createFileMemoryActivityLog(path.join(root, 'activity.json'))
    const replacedNotes = createFileReplacedNotesStore(path.join(root, 'replaced-notes.json'))
    const memory = await Effect.runPromise(
      prepareRunMemory({
        settings: { ...DEFAULT_SETTINGS, memoryInChats: true },
        session: { id: SessionId('chat-1'), projectPath: null, chatFolderPath: root },
        worker: false,
        scheduledTask: false,
        provider: createCombMemoryProvider({ personalFolder: path.join(root, 'personal') }),
        environment: { current: () => Effect.succeed('env-home') },
        activity,
        replacedNotes,
        // Ask me before saving: the user approves each save, with their own wording.
        approval: { decide: () => Promise.resolve({ kind: 'approved', editedText: 'Likes tea.' }) },
      }),
    )
    const saveNote = memory?.tools.find((tool) => tool.name === 'save_note')
    if (!saveNote) throw new Error('The Run has no save_note tool')

    const first = savedId((await saveNote.execute({ text: 'Likes coffee.' })).details)
    const second = savedId(
      (await saveNote.execute({ text: 'Likes tea.', replaces: [first] })).details,
    )

    const counted = await Effect.runPromise(activity.since(0))
    expect(counted.map((entry) => [entry.kind, entry.noteId])).toEqual([
      ['saved', first],
      ['saved', second],
    ])
    expect(await Effect.runPromise(replacedNotes.which([first, second]))).toEqual(new Set([first]))
  })
})
