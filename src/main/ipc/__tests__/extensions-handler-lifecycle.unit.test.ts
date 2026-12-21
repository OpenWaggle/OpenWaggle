import { OPENWAGGLE_EXTENSION } from '@shared/constants/extensions'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { TrustedMainActivationDependenciesTestLayer } from '../../application/__tests__/extension-trusted-main-activation-test-layer'
import type { DiscoveredExtensionPackage, ExtensionLifecycleState } from '../../extensions/types'
import { ExtensionLifecycleRepository } from '../../ports/extension-lifecycle-repository'
import { ExtensionManagerService } from '../../ports/extension-manager-service'
import { ExtensionPackageRepository } from '../../ports/extension-package-repository'
import { ExtensionProjectOverridesRepository } from '../../ports/extension-project-overrides-repository'

const { typedHandleMock, listPackagesMock, upsertLifecycleMock } = vi.hoisted(() => ({
  typedHandleMock: vi.fn(),
  listPackagesMock: vi.fn(),
  upsertLifecycleMock: vi.fn(),
}))

vi.mock('../typed-ipc', async () => {
  const { withLegacyHostOperation } = await import('./legacy-host-operations')
  return {
    hostHandle: withLegacyHostOperation(typedHandleMock),
    typedHandle: typedHandleMock,
  }
})

import { registerExtensionsHandlers } from '../extensions-handler'

const discoveredPackage: DiscoveredExtensionPackage = {
  id: 'sample-extension',
  scope: { kind: OPENWAGGLE_EXTENSION.SCOPE.GLOBAL_KIND },
  packagePath: '/tmp/user-data/extensions/sample-extension',
  manifestPath: '/tmp/user-data/extensions/sample-extension/openwaggle.extension.json',
  manifest: {
    manifestVersion: 1,
    id: 'sample-extension',
    name: 'Sample Extension',
    version: '1.0.0',
    sdk: { openwaggle: '>=0.1.0 <0.2.0' },
    sourceFiles: ['src/index.ts'],
    builtArtifacts: ['dist/index.js'],
    capabilities: [{ id: 'sample.invoke' }],
  },
  buildPlan: null,
  contentHash: 'abcdef',
  sdkCompatibility: {
    hostVersion: OPENWAGGLE_EXTENSION.SDK_VERSION,
    requiredRange: '>=0.1.0 <0.2.0',
    compatible: true,
  },
  diagnostics: [],
}

const disabledLifecycleState: ExtensionLifecycleState = {
  extensionId: 'sample-extension',
  scope: { kind: OPENWAGGLE_EXTENSION.SCOPE.GLOBAL_KIND },
  enabled: false,
  builtInputHash: null,
  buildStatus: OPENWAGGLE_EXTENSION.BUILD_RUN_STATUS.NOT_RUN,
  buildLog: null,
  loadFailedContentHash: null,
  diagnostics: [],
  installedAt: 1000,
  updatedAt: 2000,
}

function makeTestLayer(lifecycle: ExtensionLifecycleState | null = null) {
  let storedLifecycle = lifecycle
  return Layer.mergeAll(
    Layer.succeed(ExtensionManagerService, {
      listPackages: (input) => Effect.sync(() => listPackagesMock(input)),
    }),
    Layer.succeed(ExtensionLifecycleRepository, {
      get: () => Effect.sync(() => storedLifecycle),
      list: () => Effect.sync(() => (storedLifecycle ? [storedLifecycle] : [])),
      upsert: (state) =>
        Effect.sync(() => {
          storedLifecycle = state
          upsertLifecycleMock(state)
        }),
      delete: () => Effect.void,
    }),
    Layer.succeed(ExtensionProjectOverridesRepository, {
      get: () => Effect.succeed(null),
      upsert: () => Effect.void,
    }),
    Layer.succeed(ExtensionPackageRepository, {
      writePackage: (input) =>
        Effect.succeed({
          packagePath: '/tmp/package',
          manifestPath: '/tmp/package/openwaggle.extension.json',
          mode: input.mode,
        }),
      removePackage: () => Effect.succeed({ packagePath: '/tmp/package', removed: false }),
    }),
    TrustedMainActivationDependenciesTestLayer,
  )
}

function getRegisteredHandler(name: string, layer = makeTestLayer()) {
  const call = typedHandleMock.mock.calls.find(
    (candidate: readonly unknown[]) => candidate[0] === name && typeof candidate[1] === 'function',
  )
  const handler = call?.[1]
  if (typeof handler !== 'function') {
    return undefined
  }
  return (...args: unknown[]) => Effect.runPromise(Effect.provide(handler(...args), layer))
}

describe('registerExtensionsHandlers lifecycle mutations', () => {
  beforeEach(() => {
    typedHandleMock.mockReset()
    listPackagesMock.mockReset()
    upsertLifecycleMock.mockReset()
    listPackagesMock.mockReturnValue([discoveredPackage])
  })

  it('registers extensions:set-enabled and turns a disabled extension back on', async () => {
    const layer = makeTestLayer(disabledLifecycleState)
    registerExtensionsHandlers()
    const handler = getRegisteredHandler('extensions:set-enabled', layer)

    await handler?.(
      {},
      { extensionId: 'sample-extension', scope: { kind: 'global' }, enabled: true },
    )

    expect(upsertLifecycleMock).toHaveBeenCalledWith(
      expect.objectContaining({
        extensionId: 'sample-extension',
        enabled: true,
      }),
    )
  })

  it('turns off a found extension that has no lifecycle record', async () => {
    const layer = makeTestLayer()
    registerExtensionsHandlers()
    const handler = getRegisteredHandler('extensions:set-enabled', layer)

    await handler?.(
      {},
      { extensionId: 'sample-extension', scope: { kind: 'global' }, enabled: false },
    )

    expect(upsertLifecycleMock).toHaveBeenCalledWith(
      expect.objectContaining({
        extensionId: 'sample-extension',
        enabled: false,
      }),
    )
  })

  it('no longer registers the removed Trust, update, build approval and Reload channels', () => {
    registerExtensionsHandlers()

    for (const channel of [
      'extensions:set-trusted',
      'extensions:accept-update',
      'extensions:approve-build',
      'extensions:reload',
    ]) {
      expect(getRegisteredHandler(channel)).toBeUndefined()
    }
  })

  it('rejects malformed lifecycle mutation payloads before discovery', async () => {
    registerExtensionsHandlers()
    const handler = getRegisteredHandler('extensions:set-enabled')

    await expect(handler?.({}, { extensionId: 'Sample Extension' })).rejects.toThrow()
    expect(listPackagesMock).not.toHaveBeenCalled()
  })
})
