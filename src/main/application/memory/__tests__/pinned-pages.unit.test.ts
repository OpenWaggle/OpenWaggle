import { SessionId } from '@shared/types/brand'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'
import { NoteId } from '../../../domain/memory/note'
import { groupNotesForPage } from '../../../domain/memory/notes-page-groups'
import { prepareRunMemory } from '../run-memory'
import { recordingProvider, userPage } from './read-only-notes.test-support'

const LIMIT = 400

describe('a pinned page too long for the limit (#622 decision 24)', () => {
  it('is left out and counted, and the notes after it still load', async () => {
    const page = userPage({ load: 'always', details: 'x'.repeat(3 * LIMIT) })
    const short = userPage({ id: NoteId(`${page.id}-2`), load: 'always', text: 'Short page' })

    const memory = await Effect.runPromise(
      prepareRunMemory({
        settings: { ...DEFAULT_SETTINGS, memoryInChats: true, memoryAlwaysLoadedLimit: LIMIT },
        session: { id: SessionId('chat-1'), projectPath: null, chatFolderPath: '/chats/trip' },
        worker: false,
        scheduledTask: false,
        provider: recordingProvider([page, short]).provider,
        environment: { current: () => Effect.succeed('env-home') },
        approval: { decide: () => Promise.resolve({ kind: 'go-ahead' }) },
      }),
    )

    expect(memory?.opening).toMatchObject({
      sets: [{ scope: 'personal', loaded: 1, overLimit: 1 }],
      notes: [{ text: 'Short page' }],
    })
    // The Memory page marks the same one.
    expect([...groupNotesForPage([page, short], 0, LIMIT).overLimitIds]).toEqual([page.id])
  })
})
