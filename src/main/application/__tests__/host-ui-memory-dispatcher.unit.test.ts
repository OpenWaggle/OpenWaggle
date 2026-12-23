import { fromPartial } from '@total-typescript/shoehorn'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { describe, expect, it } from 'vitest'
import { MemoryProviderDirectory } from '../../ports/memory-providers'
import { SessionRepository } from '../../ports/session-repository'
import { SettingsService } from '../../services/settings-service'
import { inMemoryProvider } from '../memory/__tests__/memory-providers.test-support'
import { dispatchHostUiMemoryOperation } from '../host-ui-memory-dispatcher'

const layer = Layer.mergeAll(
  Layer.succeed(SettingsService, fromPartial({ get: () => Effect.succeed(DEFAULT_SETTINGS) })),
  Layer.succeed(
    MemoryProviderDirectory,
    fromPartial({
      registered: () =>
        Effect.succeed([inMemoryProvider({ key: 'comb', name: 'Comb' }).coordinated]),
    }),
  ),
  // The notes page names each note's Session; no channel here reads it.
  Layer.succeed(SessionRepository, fromPartial({})),
)

function dispatch(channel: Parameters<typeof dispatchHostUiMemoryOperation>[0], args: unknown[]) {
  const dispatched = Effect.gen(function* () {
    const result: unknown = yield* dispatchHostUiMemoryOperation(channel, args)
    return result
  })
  return Effect.runPromise(dispatched.pipe(Effect.provide(layer), Effect.result))
}

describe('the Memory Host UI channels (ADR 0097)', () => {
  it('lists the providers', async () => {
    const result = await dispatch('memory:list-providers', [])

    expect(result).toMatchObject({
      _tag: 'Success',
      success: { saveDestination: 'comb', providers: [{ key: 'comb', isDestination: true }] },
    })
  })

  it.each([
    ['memory:list-providers', ['extra']],
    ['memory:update-providers', [{ operation: 'rename', providerKey: 'comb' }]],
    ['memory:provider-notes-count', ['']],
    ['memory:copy-notes', [{ from: 'comb' }]],
    ['memory:import-preview', [{ kind: 'found' }]],
    ['memory:import-notes', [{ origin: 'Hermes', notes: [] }]],
    [
      'memory:resolve-note-link',
      [{ scope: { kind: 'personal' }, noteId: 'n_1', approvalToken: '' }],
    ],
    ['memory:revoke-note-link-scheme', [{ extensionId: '', scheme: 'obsidian' }]],
  ] as const)('refuses %s with arguments it cannot read', async (channel, args) => {
    const result = await dispatch(channel, [...args])

    expect(result._tag).toBe('Failure')
  })
})
