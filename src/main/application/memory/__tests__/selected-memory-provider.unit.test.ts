import type { MemoryProviderChoice } from '@shared/types/memory'
import * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'
import { PERSONAL_NOTES } from '../../../domain/memory/note'
import { MemoryProviderError, type MemoryProviderShape } from '../../../ports/memory-provider'
import { selectedMemoryProvider } from '../selected-memory-provider'
import { recordingProvider, userPage } from './read-only-pages.test-support'

function named(kind: 'comb' | 'vault') {
  const { provider } = recordingProvider([userPage({ text: kind })])
  const shaped: MemoryProviderShape = { ...provider, kind }
  return shaped
}

describe('the active Memory provider (#622 decision 5)', () => {
  it('sends each operation to the provider the setting names at that moment, and reports its kind', async () => {
    let active: MemoryProviderChoice = 'comb'
    const provider = selectedMemoryProvider({
      active: () => Effect.sync(() => active),
      providers: { comb: named('comb'), vault: named('vault') },
    })
    const listed = async () =>
      (await Effect.runPromise(provider.list({ scope: PERSONAL_NOTES }))).notes.map(
        (note) => note.text,
      )

    expect(await listed()).toEqual(['comb'])
    expect(provider.kind).toBe('comb')
    active = 'vault'
    expect(await listed()).toEqual(['vault'])
    expect(provider.kind).toBe('vault')
  })

  it('fails as unavailable when the setting cannot be read', async () => {
    const provider = selectedMemoryProvider({
      active: () =>
        Effect.fail(new MemoryProviderError('unavailable', 'Settings could not be read.')),
      providers: { comb: named('comb'), vault: named('vault') },
    })

    const error = await Effect.runPromise(Effect.flip(provider.list({ scope: PERSONAL_NOTES })))

    expect(error.reason).toBe('unavailable')
  })
})
