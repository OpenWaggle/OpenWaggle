import { fromPartial } from '@total-typescript/shoehorn'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { describe, expect, it } from 'vitest'
import { MemoryActivityLog } from '../../../ports/memory-activity-log'
import { MemoryProvider } from '../../../ports/memory-provider'
import { SettingsService } from '../../../services/settings-service'
import { createMemoryProviderCoordinator } from '../memory-provider-coordinator'
import { manageMemoryNotes } from '../notes-management'
import { inMemoryProvider, testNote } from './memory-providers.test-support'

const VAULT = 'ext:obsidian/vault'
const PAGE = `${VAULT}:Travel.md`

function harness() {
  const vault = inMemoryProvider({
    key: VAULT,
    name: 'Vault',
    readOnly: true,
    notes: [testNote(PAGE, 'Travel', { readOnly: true, load: 'on-demand' })],
  })
  const loads: string[] = []
  const coordinated = {
    ...vault.coordinated,
    provider: {
      ...vault.coordinated.provider,
      setLoad: (request: { readonly load: string }) =>
        Effect.sync(() => {
          loads.push(request.load)
        }),
    },
  }
  const { provider } = createMemoryProviderCoordinator({
    comb: inMemoryProvider({ key: 'comb' }).coordinated,
    extensions: () => [coordinated],
    choices: () =>
      Effect.succeed({ memoryProvidersEnabled: { [VAULT]: true }, memorySaveDestination: 'comb' }),
  })
  const layer = Layer.mergeAll(
    Layer.succeed(MemoryProvider, provider),
    Layer.succeed(MemoryActivityLog, fromPartial({ record: () => Effect.void })),
    Layer.succeed(SettingsService, fromPartial({ get: () => Effect.succeed(DEFAULT_SETTINGS) })),
  )
  const manage = (command: Parameters<typeof manageMemoryNotes>[0]) =>
    Effect.runPromise(manageMemoryNotes(command).pipe(Effect.provide(layer)))
  return { manage, loads, vault }
}

describe('the notes page and read-only notes (ADR 0097)', () => {
  it('refuses to edit or delete a read-only note, and changes nothing', async () => {
    const { manage, vault } = harness()
    const scope = { kind: 'personal' } as const

    const edited = await manage({
      operation: 'edit',
      scope,
      noteId: PAGE,
      text: 'Changed',
      details: '',
      until: { kind: 'keep' },
    })
    const deleted = await manage({ operation: 'delete', scope, noteIds: [PAGE] })

    expect(edited).toMatchObject({ kind: 'refused', message: expect.stringMatching(/read-only/u) })
    expect(deleted).toMatchObject({ kind: 'refused', message: expect.stringMatching(/read-only/u) })
    expect(vault.held.get(PAGE)?.text).toBe('Travel')
  })

  it('pins a read-only note through the provider’s pin, not a save', async () => {
    const { manage, loads } = harness()

    const result = await manage({
      operation: 'set-load',
      scope: { kind: 'personal' },
      noteId: PAGE,
      load: 'always',
    })

    expect(result).toEqual({ kind: 'done' })
    expect(loads).toEqual(['always'])
  })
})
