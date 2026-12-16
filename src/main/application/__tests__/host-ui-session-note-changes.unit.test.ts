import path from 'node:path'
import type { SaveNoteToolDetails } from '@shared/types/memory'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'
import { createCombMemoryProvider } from '../../adapters/memory/comb-memory-provider'
import { PERSONAL_NOTES } from '../../domain/memory/note'
import { MemoryProvider } from '../../ports/memory-provider'
import { SettingsService } from '../../services/settings-service'
import { temporaryTestDirectory } from '../../test-support/temporary-test-directory'
import { createSaveNoteTool } from '../memory/save-note-tool'
import {
  readSessionNoteChangeState,
  revertSessionNoteChange,
} from '../host-ui-session-note-changes'

const change: SaveNoteToolDetails = {
  kind: 'saved',
  scope: 'personal',
  noteId: 'n_0000000000aaaaaaaaaaaaaaaa',
  text: 'Anything',
  load: 'always',
}

const withSettings = Effect.provideService(SettingsService, {
  get: () => Effect.succeed(DEFAULT_SETTINGS),
  update: () => Effect.void,
  initialize: () => Effect.void,
  flushForTests: () => Effect.void,
})

describe('note change rows over the Host UI channels (#622)', () => {
  it('answers unavailable without a Memory provider', async () => {
    expect(
      await Effect.runPromise(
        readSessionNoteChangeState([{ sessionId: 'chat-1', toolCallId: 'call-1', change }]),
      ),
    ).toBe('unavailable')
    expect(
      await Effect.runPromise(
        revertSessionNoteChange([
          { sessionId: 'chat-1', toolCallId: 'call-1', change, action: 'undo' },
        ]).pipe(withSettings),
      ),
    ).toEqual({ state: 'unavailable', message: expect.any(String) })
  })

  it('refuses a change that does not decode', async () => {
    const refused = await Effect.runPromise(
      Effect.flip(
        readSessionNoteChangeState([
          { sessionId: 'chat-1', toolCallId: 'call-1', change: { kind: 'saved' } },
        ]),
      ),
    )
    expect(refused.message).toContain('change')
  })

  it("undoes a row's save through the Host's Memory provider", async () => {
    const root = await temporaryTestDirectory('host-ui-note-changes-')
    const provider = createCombMemoryProvider({ personalFolder: path.join(root, 'personal') })
    const saved = await createSaveNoteTool({
      scope: PERSONAL_NOTES,
      sourceSessionId: 'chat-1',
      provider,
      environment: { current: () => Effect.succeed('env-home') },
      alwaysLoadedLimit: 800,
      approval: { decide: () => Promise.resolve({ kind: 'go-ahead' }) },
    }).execute({ text: 'Answers in Spanish' })
    if (saved.details?.kind !== 'saved') throw new Error('Expected a saved note')
    const reference = { sessionId: 'chat-1', toolCallId: 'call-1', change: saved.details }
    const run = <A>(effect: Effect.Effect<A, Error, MemoryProvider | SettingsService>) =>
      Effect.runPromise(effect.pipe(Effect.provideService(MemoryProvider, provider), withSettings))

    expect(await run(readSessionNoteChangeState([reference]))).toBe('applied')
    expect(await run(revertSessionNoteChange([{ ...reference, action: 'undo' }]))).toEqual({
      state: 'undone',
    })
    expect(await run(readSessionNoteChangeState([reference]))).toBe('undone')
  })
})
