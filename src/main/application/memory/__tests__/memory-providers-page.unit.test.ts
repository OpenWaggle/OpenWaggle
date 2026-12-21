import { fromPartial } from '@total-typescript/shoehorn'
import { DEFAULT_SETTINGS, type Settings } from '@shared/types/settings'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { describe, expect, it } from 'vitest'
import {
  type CoordinatedMemoryProvider,
  DeclaredMemoryProviderCatalog,
  MemoryProviderDirectory,
} from '../../../ports/memory-providers'
import { SettingsService } from '../../../services/settings-service'
import { listMemoryProviders, updateMemoryProviders } from '../memory-providers-page'
import { inMemoryProvider } from './memory-providers.test-support'

const VAULT = 'ext:obsidian/vault'
const WIKI = 'ext:wiki/pages'
const MEM0 = 'ext:mem0/cloud'

function harness(options: { readonly vaultReadOnly?: boolean } = {}) {
  let settings: Settings = DEFAULT_SETTINGS
  const comb = inMemoryProvider({ key: 'comb', name: 'Comb' }).coordinated
  const vault: CoordinatedMemoryProvider = {
    ...inMemoryProvider({ key: VAULT, name: 'Vault', readOnly: options.vaultReadOnly === true })
      .coordinated,
    extensionId: 'obsidian',
    extensionName: 'Obsidian',
    status: () => Effect.succeed({ state: 'needs-setup', message: 'Choose a vault.' }),
  }
  const wiki = inMemoryProvider({ key: WIKI, name: 'Archive' }).coordinated
  const layer = Layer.mergeAll(
    Layer.succeed(
      SettingsService,
      fromPartial({
        get: () => Effect.sync(() => settings),
        update: (partial: Partial<Settings>) =>
          Effect.sync(() => {
            settings = { ...settings, ...partial }
          }),
      }),
    ),
    Layer.succeed(
      MemoryProviderDirectory,
      fromPartial({ registered: () => Effect.succeed([vault, comb, wiki]) }),
    ),
    Layer.succeed(DeclaredMemoryProviderCatalog, {
      listDeclared: () =>
        Effect.succeed([
          {
            key: MEM0,
            extensionId: 'mem0',
            extensionName: 'Mem0',
            packageScope: 'global',
            manifestEntry: {
              id: 'cloud',
              name: 'Mem0',
              storageKind: 'cloud',
              scopes: ['personal'],
              settingsSectionId: 'mem0-settings',
            },
          },
          // A provider that runs is listed once, from the registry.
          {
            key: VAULT,
            extensionId: 'obsidian',
            extensionName: 'Obsidian',
            packageScope: 'global',
            manifestEntry: { id: 'vault', name: 'Old name', storageKind: 'local', scopes: [] },
          },
        ]),
    }),
  )
  const run = <A>(effect: Effect.Effect<A, unknown, SettingsService | MemoryProviderDirectory>) =>
    Effect.runPromise(effect.pipe(Effect.provide(layer)))
  return { run, settings: () => settings }
}

describe('the Memory providers page (ADR 0097)', () => {
  it('lists Comb first, then running and declared providers by name, with what is on', async () => {
    const { run } = harness()

    const page = await run(listMemoryProviders())

    expect(page.saveDestination).toBe('comb')
    expect(page.providers.map((provider) => provider.key)).toEqual(['comb', WIKI, MEM0, VAULT])
    expect(page.providers[0]).toMatchObject({
      name: 'Comb',
      registered: true,
      status: { state: 'ready' },
      enabled: true,
      isDestination: true,
    })
    expect(page.providers[2]).toEqual({
      key: MEM0,
      name: 'Mem0',
      extensionId: 'mem0',
      extensionName: 'Mem0',
      registered: false,
      status: { state: 'not-running' },
      readOnly: false,
      storageKind: 'cloud',
      scopes: ['personal'],
      enabled: false,
      isDestination: false,
      settingsSectionId: 'mem0-settings',
    })
    expect(page.providers[3]).toMatchObject({
      name: 'Vault',
      extensionName: 'Obsidian',
      status: { state: 'needs-setup', message: 'Choose a vault.' },
      enabled: false,
    })
  })

  it('turns a provider on and moves new notes to it', async () => {
    const { run, settings } = harness()

    const enabled = await run(
      updateMemoryProviders({ operation: 'set-enabled', providerKey: VAULT, enabled: true }),
    )
    const moved = await run(
      updateMemoryProviders({ operation: 'set-destination', providerKey: VAULT }),
    )

    expect(enabled.kind).toBe('done')
    expect(moved).toMatchObject({ kind: 'done', page: { saveDestination: VAULT } })
    expect(settings().memoryProvidersEnabled).toEqual({ [VAULT]: true })
    expect(settings().memorySaveDestination).toBe(VAULT)
  })

  it('refuses a destination that is off, read-only, not running or unknown', async () => {
    const { run, settings } = harness({ vaultReadOnly: true })
    await run(
      updateMemoryProviders({ operation: 'set-enabled', providerKey: VAULT, enabled: true }),
    )

    const off = await run(
      updateMemoryProviders({ operation: 'set-destination', providerKey: WIKI }),
    )
    const readOnly = await run(
      updateMemoryProviders({ operation: 'set-destination', providerKey: VAULT }),
    )
    const declared = await run(
      updateMemoryProviders({ operation: 'set-destination', providerKey: MEM0 }),
    )
    const unknown = await run(
      updateMemoryProviders({ operation: 'set-enabled', providerKey: 'ext:x/y', enabled: true }),
    )

    expect(off).toEqual({
      kind: 'refused',
      message: 'Turn Archive on before saving new notes there.',
    })
    expect(readOnly).toEqual({
      kind: 'refused',
      message: 'Vault is read-only, so new notes cannot be saved there.',
    })
    expect(declared).toEqual({
      kind: 'refused',
      message: 'Mem0 is not running, so it cannot take notes now.',
    })
    expect(unknown).toEqual({
      kind: 'refused',
      message: 'OpenWaggle does not know this Memory provider.',
    })
    expect(settings().memorySaveDestination).toBe('comb')
  })

  it('refuses turning off the provider new notes go to', async () => {
    const { run, settings } = harness()

    const result = await run(
      updateMemoryProviders({ operation: 'set-enabled', providerKey: 'comb', enabled: false }),
    )

    expect(result).toMatchObject({ kind: 'refused', message: expect.stringContaining('Comb is') })
    expect(settings().memoryProvidersEnabled).toEqual({})
  })
})
