import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import { SessionId } from '@shared/types/brand'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'
import { createCombMemoryProvider } from '../../../adapters/memory/comb-memory-provider'
import { createFileSeenNotesStore } from '../../../adapters/memory/file-seen-notes-store'
import { type Note, NoteId, PERSONAL_NOTES } from '../../../domain/memory/note'
import type { AgentKernelRunMemory } from '../../../ports/agent-kernel-memory'
import { temporaryTestDirectory } from '../../../test-support/temporary-test-directory'
import { prepareRunMemory } from '../run-memory'

const environment = { current: () => Effect.succeed('env-home') }

async function harness() {
  const root = await temporaryTestDirectory('note-updates-')
  const provider = createCombMemoryProvider({ personalFolder: path.join(root, 'personal') })
  const seenNotes = createFileSeenNotesStore(path.join(root, 'seen'))
  const prepare = async (chatId: string) => {
    const memory = await Effect.runPromise(
      prepareRunMemory({
        settings: { ...DEFAULT_SETTINGS, memoryInChats: true },
        session: { id: SessionId(chatId), projectPath: null, chatFolderPath: root },
        worker: false,
        scheduledTask: false,
        provider,
        environment,
        approval: { decide: () => Promise.resolve({ kind: 'go-ahead' }) },
        seenNotes,
      }),
    )
    if (!memory) throw new Error('Expected the Chat Run to get Memory')
    return memory
  }
  return { root, provider, seenNotes, prepare }
}

async function save(memory: AgentKernelRunMemory, text: string) {
  const tool = memory.tools.find((candidate) => candidate.name === 'save_note')
  if (!tool) throw new Error('The Run has no save_note tool')
  const result = await tool.execute({ text })
  if (result.details?.kind !== 'saved') throw new Error(`The note was not saved: ${result.text}`)
  return NoteId(result.details.noteId)
}

/** What a harness does with a Run's updates: delivers them, so the Session was shown them. */
function deliver(memory: AgentKernelRunMemory) {
  memory.onPendingUpdatesDelivered?.(memory.pendingUpdates.map((update) => update.updateId))
}

function settingsNote(id: NoteId, text: string) {
  const note: Note = {
    id,
    environmentId: 'env-home',
    text,
    load: 'always',
    createdAt: 1,
    updatedAt: 2,
    generatedBy: 'user',
  }
  return note
}

describe('note updates for an open Session', () => {
  it('tells an open Chat about a note another Chat saved, once it is delivered', async () => {
    const { prepare } = await harness()
    deliver(await prepare('chat-a'))
    const noteId = await save(await prepare('chat-b'), 'Answers in Spanish.')

    const undelivered = await prepare('chat-a')
    const retried = await prepare('chat-a')

    expect(undelivered.pendingUpdates).toHaveLength(1)
    const [update] = undelivered.pendingUpdates
    expect(update?.text).toContain(`- [${noteId}] Answers in Spanish.`)
    expect(update?.details).toEqual({
      kind: 'notes-changed',
      updateId: update?.updateId,
      added: [
        {
          noteId,
          scope: 'personal',
          text: 'Answers in Spanish.',
          origin: { kind: 'session', sessionId: 'chat-b' },
        },
      ],
      changed: [],
      removed: [],
      counts: { added: 1, changed: 0, removed: 0 },
    })
    // A Run that failed before delivering it leaves it for the next Run, under the same ID.
    expect(retried.pendingUpdates.map((pending) => pending.updateId)).toEqual([update?.updateId])

    deliver(retried)
    expect((await prepare('chat-a')).pendingUpdates).toEqual([])
  })

  it('never tells a Chat about its own saves', async () => {
    const { prepare } = await harness()
    const first = await prepare('chat-a')
    deliver(first)
    await save(first, 'Likes tea.')

    expect((await prepare('chat-a')).pendingUpdates).toEqual([])
  })

  it('names a change from Settings and a removal', async () => {
    const { prepare, provider } = await harness()
    const tea = await save(await prepare('chat-b'), 'Likes tea.')
    const spanish = await save(await prepare('chat-b'), 'Answers in Spanish.')
    deliver(await prepare('chat-a'))

    await Effect.runPromise(
      provider.save({ scope: PERSONAL_NOTES, note: settingsNote(spanish, 'Answers in Catalan.') }),
    )
    await Effect.runPromise(provider.delete({ scope: PERSONAL_NOTES, ids: [tea] }))
    const [update] = (await prepare('chat-a')).pendingUpdates

    expect(update?.details.changed).toEqual([
      {
        noteId: spanish,
        scope: 'personal',
        text: 'Answers in Catalan.',
        previousText: 'Answers in Spanish.',
        origin: { kind: 'settings' },
      },
    ])
    expect(update?.details.removed).toEqual([
      { noteId: tea, scope: 'personal', text: 'Likes tea.', origin: { kind: 'unknown' } },
    ])
    expect(update?.details.counts).toEqual({ added: 0, changed: 1, removed: 1 })
  })

  it('gives a new update ID when a change comes back after it was delivered', async () => {
    const { prepare, provider } = await harness()
    deliver(await prepare('chat-a'))
    const noteId = await save(await prepare('chat-b'), 'Likes tea.')
    const added = await prepare('chat-a')
    deliver(added)
    await Effect.runPromise(provider.delete({ scope: PERSONAL_NOTES, ids: [noteId] }))
    deliver(await prepare('chat-a'))
    await Effect.runPromise(
      provider.save({ scope: PERSONAL_NOTES, note: settingsNote(noteId, 'Likes tea.') }),
    )

    const restored = await prepare('chat-a')

    expect(restored.pendingUpdates).toHaveLength(1)
    expect(restored.pendingUpdates[0]?.updateId).not.toBe(added.pendingUpdates[0]?.updateId)
  })

  it('gives no update when the record of what a Session was shown cannot be read', async () => {
    const { prepare, root } = await harness()
    await save(await prepare('chat-b'), 'Likes tea.')
    // A folder where the record should be: it cannot be read.
    await mkdir(path.join(root, 'seen', 'chat-a.json'), { recursive: true })

    const memory = await prepare('chat-a')

    expect(memory.pendingUpdates).toEqual([])
    expect(memory.onPendingUpdatesDelivered).toBeUndefined()
  })
})
