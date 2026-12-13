import { fauxProvider } from '@earendil-works/pi-ai'
import type { ExtensionFactory } from '@earendil-works/pi-coding-agent'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  createPiProviderCatalogSnapshotFromServices,
  createPiRuntimeServices,
} from '../pi-provider-catalog'
import { createTempProject, path } from './pi-provider-catalog.test-utils'

afterEach(() => {
  vi.unstubAllEnvs()
})

/** A keyless provider: Pi marks it configured only once an availability pass has checked it. */
function keylessProvider() {
  return fauxProvider({ provider: 'keyless-provider', models: [{ id: 'keyless-model' }] }).provider
}

/**
 * The catalog of a temporary project whose extensions register `providers`, read the moment the
 * services build returns, as the Host's provider service reads it. Pi's agent directory is inside
 * the project.
 */
async function catalogRightAfterBuild(providers: readonly ReturnType<typeof keylessProvider>[]) {
  const root = await createTempProject()
  vi.stubEnv('HOME', path.join(root, 'home'))
  vi.stubEnv('PI_CODING_AGENT_DIR', path.join(root, 'pi-agent'))
  const extension: ExtensionFactory = (pi) => {
    for (const provider of providers) pi.registerProvider(provider)
  }
  const services = await createPiRuntimeServices(root, { trustedExtensionFactories: [extension] })
  return await createPiProviderCatalogSnapshotFromServices(services)
}

function catalogModel(
  snapshot: Awaited<ReturnType<typeof createPiProviderCatalogSnapshotFromServices>>,
  providerId: string,
) {
  return snapshot.providers.find((group) => group.provider === providerId)?.models[0]
}

// End to end through the Host's own build (`createSettledAgentSessionServices`, #603):
// `pi-settled-session-services.unit.test.ts` holds the race in order with gates; this checks the
// catalog the provider service builds from it. Pi checks a provider an extension registers in a
// pass it does not await, and only the newest pass writes the availability snapshot, so a catalog
// read before it listed a keyless provider's models as unavailable and the composer showed the
// model as a raw id (D8).
describe('the provider catalog and Pi availability', () => {
  it('lists a keyless provider an extension registers as available', async () => {
    const snapshot = await catalogRightAfterBuild([keylessProvider()])

    expect(snapshot.availabilitySettled).toBe(true)
    expect(catalogModel(snapshot, 'keyless-provider')).toMatchObject({
      ref: 'keyless-provider/keyless-model',
      available: true,
    })
    expect(snapshot.configuredAuthProviders.has('keyless-provider')).toBe(true)
  })

  it('still builds the catalog when Pi cannot check every provider', async () => {
    const broken = fauxProvider({ provider: 'broken-provider', models: [{ id: 'broken-model' }] })
    const snapshot = await catalogRightAfterBuild([
      keylessProvider(),
      {
        ...broken.provider,
        auth: {
          apiKey: {
            name: 'Broken',
            resolve: async () => ({ auth: {} }),
            check: async () => {
              throw new Error('the key check failed')
            },
          },
        },
      },
    ])

    // Pi keeps the snapshot it has when a pass fails, so every pass that checks the broken provider
    // leaves the keyless one unchecked too; the catalog still lists both as Pi does.
    expect(catalogModel(snapshot, 'broken-provider')?.ref).toBe('broken-provider/broken-model')
    expect(catalogModel(snapshot, 'keyless-provider')?.ref).toBe('keyless-provider/keyless-model')
  })
})
