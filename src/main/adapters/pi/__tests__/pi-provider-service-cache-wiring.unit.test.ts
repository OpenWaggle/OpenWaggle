import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ExtensionLifecycleRepository } from '../../../ports/extension-lifecycle-repository'
import { ExtensionManagerService } from '../../../ports/extension-manager-service'
import { ExtensionProjectOverridesRepository } from '../../../ports/extension-project-overrides-repository'
import { ProviderService } from '../../../ports/provider-service'
import type { ProviderCatalogSnapshot } from '../pi-provider-catalog-types'

const { createSnapshot } = vi.hoisted(() => ({ createSnapshot: vi.fn() }))

vi.mock('../pi-provider-catalog', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../pi-provider-catalog')>()),
  createPiProviderCatalogSnapshot: createSnapshot,
  getPiAgentDir: () => '/nonexistent/ow-cache-wiring-agent-dir',
}))

import { ProviderServiceLive } from '../pi-provider-service'

const snapshot: ProviderCatalogSnapshot = {
  availabilitySettled: true,
  providers: [],
  providerNames: new Map(),
  apiKeyProviders: new Set(),
  oauthProviders: new Set(),
  credentials: new Map(),
  configuredAuthProviders: new Set(),
  defaultModels: new Map(),
  extensionLoadErrors: [],
}

const layer = ProviderServiceLive.pipe(
  Layer.provide(
    Layer.mergeAll(
      Layer.succeed(ExtensionManagerService, { listPackages: () => Effect.succeed([]) }),
      Layer.succeed(ExtensionLifecycleRepository, {
        get: () => Effect.succeed(null),
        list: () => Effect.succeed([]),
        upsert: () => Effect.void,
      }),
      Layer.succeed(ExtensionProjectOverridesRepository, {
        get: () => Effect.succeed(null),
        upsert: () => Effect.void,
      }),
    ),
  ),
)

describe('ProviderServiceLive', () => {
  beforeEach(() => {
    createSnapshot.mockReset()
  })

  it("reads a project's Pi catalog once for every lookup in quick succession", async () => {
    createSnapshot.mockResolvedValue(snapshot)

    await Effect.runPromise(
      Effect.gen(function* () {
        const providers = yield* ProviderService
        yield* providers.getAll('/repo')
        yield* providers.getAll('/repo')
        yield* providers.get('anthropic', '/repo')
        yield* providers.isKnownModel('anthropic/claude-opus-4-5', '/repo')
      }).pipe(Effect.provide(layer)),
    )

    expect(createSnapshot).toHaveBeenCalledTimes(1)
  })

  it('builds the catalog again after one read before provider availability settled (#603)', async () => {
    createSnapshot
      .mockResolvedValueOnce({ ...snapshot, availabilitySettled: false })
      .mockResolvedValue(snapshot)

    await Effect.runPromise(
      Effect.gen(function* () {
        const providers = yield* ProviderService
        yield* providers.getAll('/repo')
        yield* providers.getAll('/repo')
        yield* providers.getAll('/repo')
      }).pipe(Effect.provide(layer)),
    )

    expect(createSnapshot).toHaveBeenCalledTimes(2)
  })
})
