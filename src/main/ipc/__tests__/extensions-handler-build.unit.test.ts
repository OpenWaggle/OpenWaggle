import { OPENWAGGLE_EXTENSION } from '@shared/constants/extensions'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DiscoveredExtensionPackage, ExtensionLifecycleState } from '../../extensions/types'
import { ExtensionBuildRunner } from '../../ports/extension-build-runner'
import { ExtensionLifecycleRepository } from '../../ports/extension-lifecycle-repository'
import { ExtensionManagerService } from '../../ports/extension-manager-service'
import { ExtensionProjectOverridesRepository } from '../../ports/extension-project-overrides-repository'

const { typedHandleMock, upsertLifecycleMock } = vi.hoisted(() => ({
  typedHandleMock: vi.fn(),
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

const localBuildPackage: DiscoveredExtensionPackage = {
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
  },
  buildPlan: {
    installSource: OPENWAGGLE_EXTENSION.INSTALL_SOURCE.LOCAL_BUILD,
    command: 'pnpm build',
    outputPaths: ['dist/index.js'],
    buildRequired: true,
    inputHash: 'build-plan-hash',
  },
  contentHash: 'abcdef',
  sdkCompatibility: {
    hostVersion: OPENWAGGLE_EXTENSION.SDK_VERSION,
    requiredRange: '>=0.1.0 <0.2.0',
    compatible: true,
  },
  diagnostics: [],
}

function makeTestLayer(lifecycle: ExtensionLifecycleState | null) {
  return Layer.mergeAll(
    Layer.succeed(ExtensionManagerService, {
      listPackages: () => Effect.succeed([localBuildPackage]),
    }),
    Layer.succeed(ExtensionBuildRunner, {
      run: () => Effect.succeed({ exitCode: 0, stdout: 'built', stderr: '' }),
    }),
    Layer.succeed(ExtensionLifecycleRepository, {
      get: () => Effect.succeed(lifecycle),
      list: () => Effect.succeed(lifecycle ? [lifecycle] : []),
      upsert: (state) => Effect.sync(() => upsertLifecycleMock(state)),
    }),
    Layer.succeed(ExtensionProjectOverridesRepository, {
      get: () => Effect.succeed(null),
      upsert: () => Effect.void,
    }),
  )
}

function getRegisteredHandler(channel: string, layer: ReturnType<typeof makeTestLayer>) {
  const call = typedHandleMock.mock.calls.find(
    (candidate: readonly unknown[]) =>
      candidate[0] === channel && typeof candidate[1] === 'function',
  )
  const handler = call?.[1]
  if (typeof handler !== 'function') {
    return undefined
  }
  return (...args: unknown[]) => Effect.runPromise(Effect.provide(handler(...args), layer))
}

const builtLifecycle: ExtensionLifecycleState = {
  extensionId: 'sample-extension',
  scope: { kind: OPENWAGGLE_EXTENSION.SCOPE.GLOBAL_KIND },
  enabled: true,
  builtInputHash: 'build-plan-hash',
  buildStatus: OPENWAGGLE_EXTENSION.BUILD_RUN_STATUS.SUCCEEDED,
  buildLog: 'built',
  loadFailedContentHash: null,
  diagnostics: [],
  installedAt: 1000,
  updatedAt: 2000,
}

// ADR 0095: a local build runs by itself when the package is found; there is no approval channel.
describe('registerExtensionsHandlers local builds', () => {
  beforeEach(() => {
    typedHandleMock.mockReset()
    upsertLifecycleMock.mockReset()
  })

  it('does not register a build approval channel', () => {
    registerExtensionsHandlers()

    expect(getRegisteredHandler('extensions:approve-build', makeTestLayer(null))).toBeUndefined()
  })

  it('lists a local-build package built for its current sources as built and running', async () => {
    registerExtensionsHandlers()
    const handler = getRegisteredHandler('extensions:list-packages', makeTestLayer(builtLifecycle))

    const view = await handler?.({}, { projectPaths: [] })

    expect(view).toMatchObject({
      packages: [
        {
          buildPlan: { buildRequired: true, built: true },
          lifecycle: { enabled: true, running: true },
        },
      ],
    })
  })

  it('lists a local-build package whose build has not run as on but not running', async () => {
    registerExtensionsHandlers()
    const handler = getRegisteredHandler('extensions:list-packages', makeTestLayer(null))

    const view = await handler?.({}, { projectPaths: [] })

    expect(view).toMatchObject({
      packages: [
        {
          buildPlan: { buildRequired: true, built: false },
          lifecycle: { enabled: true, running: false },
        },
      ],
    })
    expect(upsertLifecycleMock).not.toHaveBeenCalled()
  })
})
