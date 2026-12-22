import type { ReadOnlyMemoryProviderDefinition } from '@openwaggle/extension-sdk'
import { fromPartial } from '@total-typescript/shoehorn'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { describe, expect, it, vi } from 'vitest'
import type { SessionHostEventPayload } from '@shared/types/session-host-event'
import { installSessionHostEventPublisher } from '../../../session-host/session-host-events'
import { inMemoryProvider } from '../../../application/memory/__tests__/memory-providers.test-support'
import type { DiscoveredExtensionPackage } from '../../../extensions/types'
import { ExtensionMemoryProviderRegistry } from '../../../ports/extension-memory-provider-registry'
import { MemoryProviderDirectory } from '../../../ports/memory-providers'
import { SettingsService } from '../../../services/settings-service'
import { InMemoryExtensionMemoryProviderRegistryLive } from '../../extensions/in-memory-extension-memory-provider-registry'
import { declaredMemoryProviders } from '../declared-memory-providers'
import { memoryProvidersLayer } from '../memory-providers-live'

const vault: ReadOnlyMemoryProviderDefinition = {
  id: 'vault',
  name: 'Vault',
  storageKind: 'local',
  scopes: ['personal'],
  readOnly: true,
  list: () => Promise.resolve({ notes: [] }),
  search: () => Promise.resolve({ results: [] }),
}

describe('the Host Memory layer (ADR 0097)', () => {
  it('runs the providers registered in the registry the extensions share', async () => {
    const comb = inMemoryProvider({ key: 'comb' }).coordinated.provider
    // Built once: the Memory layer and the extensions' layer get the same registry.
    const layer = Layer.mergeAll(
      memoryProvidersLayer(Effect.succeed(comb)).pipe(
        Layer.provide(InMemoryExtensionMemoryProviderRegistryLive),
      ),
      InMemoryExtensionMemoryProviderRegistryLive,
    ).pipe(
      Layer.provide(
        Layer.succeed(
          SettingsService,
          fromPartial({ get: () => Effect.succeed(DEFAULT_SETTINGS) }),
        ),
      ),
    )

    const keys = await Effect.runPromise(
      Effect.gen(function* () {
        const registry = yield* ExtensionMemoryProviderRegistry
        registry.register({
          key: 'ext:obsidian/vault',
          extensionId: 'obsidian',
          extensionName: 'Obsidian',
          providerId: 'vault',
          packageScope: 'global',
          definition: vault,
        })
        const registered = yield* (yield* MemoryProviderDirectory).registered()
        return registered.map((provider) => provider.key)
      }).pipe(Effect.provide(layer)),
    )

    expect(keys).toEqual(['comb', 'ext:obsidian/vault'])
  })

  it('tells the windows when an extension registers a provider or its notes change', async () => {
    vi.useFakeTimers()
    const published: SessionHostEventPayload[] = []
    const release = installSessionHostEventPublisher((payload) => published.push(payload))
    try {
      const comb = inMemoryProvider({ key: 'comb' }).coordinated.provider
      const layer = Layer.mergeAll(
        memoryProvidersLayer(Effect.succeed(comb)).pipe(
          Layer.provide(InMemoryExtensionMemoryProviderRegistryLive),
        ),
        InMemoryExtensionMemoryProviderRegistryLive,
      ).pipe(
        Layer.provide(
          Layer.succeed(
            SettingsService,
            fromPartial({ get: () => Effect.succeed(DEFAULT_SETTINGS) }),
          ),
        ),
      )

      await Effect.runPromise(
        Effect.gen(function* () {
          const registry = yield* ExtensionMemoryProviderRegistry
          registry.register({
            key: 'ext:obsidian/vault',
            extensionId: 'obsidian',
            extensionName: 'Obsidian',
            providerId: 'vault',
            packageScope: 'global',
            definition: vault,
          })
          registry.notifyChanged('obsidian', 'vault')
        }).pipe(Effect.provide(layer)),
      )
      vi.advanceTimersByTime(1000)

      expect(
        published.map((event) => event.kind === 'memory-providers-changed' && event.change),
      ).toEqual(['registered', 'notes-changed'])
    } finally {
      release()
      vi.useRealTimers()
    }
  })

  it('lists the providers each extension manifest declares', () => {
    const packages = [
      fromPartial<DiscoveredExtensionPackage>({
        scope: { kind: 'project', projectPath: '/repo' },
        manifest: fromPartial({
          id: 'obsidian',
          name: 'Obsidian',
          contributions: {
            memoryProviders: [
              { id: 'vault', name: 'Vault', storageKind: 'local', scopes: ['personal'] },
            ],
          },
        }),
      }),
      fromPartial<DiscoveredExtensionPackage>({ scope: { kind: 'global' }, manifest: null }),
      fromPartial<DiscoveredExtensionPackage>({
        scope: { kind: 'global' },
        manifest: fromPartial({ id: 'themes', name: 'Themes' }),
      }),
    ]

    expect(declaredMemoryProviders(packages)).toEqual([
      {
        key: 'ext:obsidian/vault',
        extensionId: 'obsidian',
        extensionName: 'Obsidian',
        packageScope: 'project',
        projectPath: '/repo',
        manifestEntry: { id: 'vault', name: 'Vault', storageKind: 'local', scopes: ['personal'] },
      },
    ])
  })
})
