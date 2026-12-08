import path from 'node:path'
import { createFauxCore, createProvider } from '@earendil-works/pi-ai'
import { type ExtensionFactory, ModelRuntime } from '@earendil-works/pi-coding-agent'
import { describe, expect, it, vi } from 'vitest'
import { temporaryTestDirectory } from '../../../test-support/temporary-test-directory'
import {
  createSettledAgentSessionServices,
  piProviderAvailabilitySettled,
} from '../pi-settled-session-services'

const PROVIDER = 'resolved-key'

/**
 * A provider whose key is looked up by a function, as the QA faux provider's is. Pi does not mark
 * such a provider configured when it registers it, only once an availability pass has checked it.
 * Each lookup waits for the gate that was current when it started.
 */
function resolvedKeyExtension(gate: { current: Promise<void>; lookups: Promise<void>[] }) {
  const factory: ExtensionFactory = (pi) => {
    const core = createFauxCore({ provider: PROVIDER, models: [{ id: 'model', name: 'Model' }] })
    pi.registerProvider(
      createProvider({
        id: core.provider,
        name: 'Resolved key',
        auth: {
          apiKey: {
            name: 'Key',
            resolve: async () => {
              const waitFor = gate.current
              gate.lookups.push(waitFor)
              await waitFor
              return { auth: { apiKey: 'key' } }
            },
          },
        },
        models: core.models,
        api: { stream: core.stream, streamSimple: core.streamSimple },
      }),
    )
  }
  return factory
}

/** One macrotask: every microtask queued before it, such as a resolved build, has run. */
function nextMacrotask() {
  return new Promise<void>((resolve) => setImmediate(resolve))
}

/**
 * A runtime and extension in the order #603 needs, without timing luck:
 * 1. registering the provider starts a refresh, held at its start;
 * 2. the refresh `createAgentSessionServices` awaits takes an availability pass, and its key lookup
 *    waits for gate A;
 * 3. the held refresh is let go and takes a newer pass, whose lookup waits for gate B;
 * 4. gate A opens: the awaited pass ends, superseded, and applies nothing.
 */
async function supersededBuild(settleTimeoutMs?: number) {
  const directory = await temporaryTestDirectory('openwaggle-pi-settle-')
  const agentDir = path.join(directory, 'agent')
  const modelRuntime = await ModelRuntime.create({
    authPath: path.join(agentDir, 'auth.json'),
    modelsPath: path.join(agentDir, 'models.json'),
  })
  const gateA = Promise.withResolvers<void>()
  const gateB = Promise.withResolvers<void>()
  const held = Promise.withResolvers<void>()
  const gate = { current: gateA.promise, lookups: new Array<Promise<void>>() }
  const refresh = modelRuntime.refresh.bind(modelRuntime)
  const refreshes: Promise<unknown>[] = []
  modelRuntime.refresh = (options) => {
    const first = refreshes.length === 0
    const refreshing = first ? held.promise.then(() => refresh(options)) : refresh(options)
    refreshes.push(refreshing)
    return refreshing
  }

  const build = createSettledAgentSessionServices(
    {
      cwd: directory,
      agentDir,
      modelRuntime,
      resourceLoaderOptions: {
        extensionFactories: [resolvedKeyExtension(gate)],
        noSkills: true,
        noPromptTemplates: true,
        noThemes: true,
        noContextFiles: true,
      },
    },
    settleTimeoutMs,
  )
  // What the build returned, read the moment it returned: a later pass may still change it.
  const returned = build.then((services) => ({
    availabilitySettled: piProviderAvailabilitySettled(services),
    configured: services.modelRuntime.getProviderAuthStatus(PROVIDER).configured,
    available: services.modelRuntime
      .getAvailableSnapshot()
      .some((model) => model.provider === PROVIDER),
  }))

  await vi.waitFor(() => expect(gate.lookups).toContain(gateA.promise))
  gate.current = gateB.promise
  held.resolve()
  await vi.waitFor(() => expect(gate.lookups).toContain(gateB.promise))
  gateA.resolve()
  await Promise.allSettled(refreshes.slice(1))
  await nextMacrotask()
  return { returned, releaseNewerPass: () => gateB.resolve() }
}

describe('Pi session services with settled provider availability (#603)', () => {
  it('returns once the newer availability pass applied, with the provider configured', async () => {
    const { returned, releaseNewerPass } = await supersededBuild()

    releaseNewerPass()

    await expect(returned).resolves.toEqual({
      availabilitySettled: true,
      configured: true,
      available: true,
    })
  })

  it('stops waiting at its bound and says the availability did not settle', async () => {
    const { returned, releaseNewerPass } = await supersededBuild(10)

    await expect(returned).resolves.toEqual({
      availabilitySettled: false,
      configured: false,
      available: false,
    })
    releaseNewerPass()
  })
})
