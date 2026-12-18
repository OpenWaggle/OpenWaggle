import { SessionId } from '@shared/types/brand'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'
import { prepareRunMemory } from '../run-memory'
import { recordingProvider, userPage } from './read-only-pages.test-support'

/* Joined at run time so secret scanners never see a whole fake secret in the source. */
const API_KEY = ['sk-', 'proj-', 'A1b2C3d4E5f6G7h8I9j0'].join('')

const chat = {
  id: SessionId('chat-read-only'),
  projectPath: null,
  chatFolderPath: '/home/.openwaggle/chats/2026-12-17-keys-chat0001',
}

function openingFor(provider: ReturnType<typeof recordingProvider>['provider']) {
  return Effect.runPromise(
    prepareRunMemory({
      settings: { ...DEFAULT_SETTINGS, memoryInChats: true },
      session: chat,
      worker: false,
      scheduledTask: false,
      provider,
      environment: { current: () => Effect.succeed('env-home') },
      approval: { decide: () => Promise.resolve({ kind: 'go-ahead' }) },
    }),
  )
}

describe('a page the user pinned in their vault, at the opening', () => {
  it('reaches the model with its secrets scrubbed, as search results do', async () => {
    const page = userPage({
      text: 'Deploy keys',
      details: `The staging key is ${API_KEY}, rotate it monthly.`,
      load: 'always',
    })
    const memory = await openingFor(recordingProvider([page]).provider)
    if (memory?.opening.kind !== 'loaded') throw new Error('Expected the notes to load')
    expect(memory.opening.text).toContain('rotate it monthly')
    expect(memory.opening.text).not.toContain(API_KEY)
    // The page itself is the user's: nothing is written back to it.
    expect(page.details).toContain(API_KEY)
  })
})
