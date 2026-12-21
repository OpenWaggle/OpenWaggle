import { OPENWAGGLE_EXTENSION } from '@shared/constants/extensions'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { describe, expect, it } from 'vitest'
import type { DiscoveredExtensionPackage, ExtensionLifecycleState } from '../../extensions/types'
import { ExtensionLifecycleRepository } from '../../ports/extension-lifecycle-repository'
import { ExtensionManagerService } from '../../ports/extension-manager-service'
import { ExtensionProjectOverridesRepository } from '../../ports/extension-project-overrides-repository'
import { setExtensionEnabled } from '../extension-lifecycle-service'
import { listExtensionPackagesView } from '../extension-manager-view-service'
import { TrustedMainActivationDependenciesTestLayer } from './extension-trusted-main-activation-test-layer'

/*
 * ADR 0096: installing an extension is trusting it. A found extension is on until the person
 * turns it off, there is no Trust, grant or Reload step, and turning it on again retries it.
 */

const PROJECT_PATH = '/tmp/project'
const PROJECT_SCOPE = {
  kind: OPENWAGGLE_EXTENSION.SCOPE.PROJECT_KIND,
  projectPath: PROJECT_PATH,
} as const

const discoveredManifest = {
  manifestVersion: 1,
  id: 'sample-extension',
  name: 'Sample Extension',
  version: '1.0.0',
  sdk: { openwaggle: '>=0.1.0 <0.2.0' },
  sourceFiles: ['src/index.ts'],
  builtArtifacts: ['dist/index.js'],
  capabilities: [{ id: 'sample.invoke' }],
} satisfies NonNullable<DiscoveredExtensionPackage['manifest']>

const discoveredPackage: DiscoveredExtensionPackage = {
  id: 'sample-extension',
  scope: PROJECT_SCOPE,
  packagePath: '/tmp/project/.openwaggle/extensions/sample-extension',
  manifestPath: '/tmp/project/.openwaggle/extensions/sample-extension/openwaggle.extension.json',
  manifest: discoveredManifest,
  buildPlan: null,
  contentHash: 'abcdef',
  sdkCompatibility: {
    hostVersion: OPENWAGGLE_EXTENSION.SDK_VERSION,
    requiredRange: '>=0.1.0 <0.2.0',
    compatible: true,
  },
  diagnostics: [],
}

const privilegedPackage: DiscoveredExtensionPackage = {
  ...discoveredPackage,
  manifest: {
    ...discoveredManifest,
    builtArtifacts: ['dist/index.js', 'dist/renderer.js'],
    network: { origins: ['https://api.github.com'] },
    trusted: { renderer: 'dist/renderer.js' },
  },
}

const lifecycleState: ExtensionLifecycleState = {
  extensionId: 'sample-extension',
  scope: PROJECT_SCOPE,
  enabled: true,
  builtInputHash: null,
  buildStatus: OPENWAGGLE_EXTENSION.BUILD_RUN_STATUS.NOT_RUN,
  buildLog: null,
  loadFailedContentHash: null,
  diagnostics: [],
  installedAt: 1000,
  updatedAt: 2000,
}

function makeTestHarness(input: {
  readonly packages: readonly DiscoveredExtensionPackage[]
  readonly lifecycle: ExtensionLifecycleState | null
}) {
  let storedLifecycle = input.lifecycle
  return {
    layer: Layer.mergeAll(
      Layer.succeed(ExtensionManagerService, {
        listPackages: () => Effect.succeed(input.packages),
      }),
      Layer.succeed(ExtensionLifecycleRepository, {
        get: () => Effect.sync(() => storedLifecycle),
        list: () => Effect.sync(() => (storedLifecycle ? [storedLifecycle] : [])),
        upsert: (state) =>
          Effect.sync(() => {
            storedLifecycle = state
          }),
      }),
      Layer.succeed(ExtensionProjectOverridesRepository, {
        get: () => Effect.succeed(null),
        upsert: () => Effect.void,
      }),
      TrustedMainActivationDependenciesTestLayer,
    ),
    getStoredLifecycle: () => storedLifecycle,
  }
}

function setEnabled(layer: ReturnType<typeof makeTestHarness>['layer'], enabled: boolean) {
  return Effect.runPromise(
    setExtensionEnabled({ extensionId: 'sample-extension', scope: PROJECT_SCOPE, enabled }).pipe(
      Effect.provide(layer),
    ),
  )
}

describe('extension enable lifecycle', () => {
  it('shows a found extension with no lifecycle record as on and running', async () => {
    const harness = makeTestHarness({ packages: [privilegedPackage], lifecycle: null })

    const view = await Effect.runPromise(
      listExtensionPackagesView({ projectPaths: [PROJECT_PATH] }).pipe(
        Effect.provide(harness.layer),
      ),
    )

    expect(view.packages[0]?.lifecycle).toMatchObject({
      enabled: true,
      running: true,
      loadFailed: false,
    })
    expect(harness.getStoredLifecycle()).toBeNull()
  })

  it('turns off a found extension that has no lifecycle record', async () => {
    const harness = makeTestHarness({ packages: [discoveredPackage], lifecycle: null })

    const view = await setEnabled(harness.layer, false)

    expect(harness.getStoredLifecycle()).toMatchObject({
      extensionId: 'sample-extension',
      enabled: false,
    })
    expect(view.packages[0]?.lifecycle).toMatchObject({ enabled: false, running: false })
  })

  it('turns a privileged extension back on with no Trust or grant step', async () => {
    const harness = makeTestHarness({
      packages: [privilegedPackage],
      lifecycle: { ...lifecycleState, enabled: false },
    })

    const view = await setEnabled(harness.layer, true)

    expect(harness.getStoredLifecycle()).toMatchObject({ enabled: true })
    expect(view.packages[0]?.lifecycle).toMatchObject({ enabled: true, running: true })
  })

  it('retries a failed build and a failed load when turned back on', async () => {
    const harness = makeTestHarness({
      packages: [discoveredPackage],
      lifecycle: {
        ...lifecycleState,
        enabled: false,
        builtInputHash: 'failed-build-input',
        buildStatus: OPENWAGGLE_EXTENSION.BUILD_RUN_STATUS.FAILED,
        buildLog: 'build failed',
        loadFailedContentHash: 'abcdef',
        diagnostics: [
          {
            severity: 'error',
            code: OPENWAGGLE_EXTENSION.DIAGNOSTIC.CODE.BUILD_FAILED,
            message: 'build failed',
          },
          {
            severity: 'error',
            code: OPENWAGGLE_EXTENSION.DIAGNOSTIC.CODE.RUNTIME_LOAD_FAILED,
            message: 'load failed',
          },
        ],
      },
    })

    await setEnabled(harness.layer, true)

    expect(harness.getStoredLifecycle()).toMatchObject({
      enabled: true,
      builtInputHash: null,
      buildStatus: OPENWAGGLE_EXTENSION.BUILD_RUN_STATUS.NOT_RUN,
      loadFailedContentHash: null,
      diagnostics: [],
    })
  })

  it('keeps a successful build when the extension is turned off', async () => {
    const harness = makeTestHarness({
      packages: [discoveredPackage],
      lifecycle: {
        ...lifecycleState,
        builtInputHash: 'built-input',
        buildStatus: OPENWAGGLE_EXTENSION.BUILD_RUN_STATUS.SUCCEEDED,
      },
    })

    await setEnabled(harness.layer, false)

    expect(harness.getStoredLifecycle()).toMatchObject({
      enabled: false,
      builtInputHash: 'built-input',
      buildStatus: OPENWAGGLE_EXTENSION.BUILD_RUN_STATUS.SUCCEEDED,
    })
  })

  it('rejects a change for an extension that was not found', async () => {
    const harness = makeTestHarness({ packages: [], lifecycle: null })

    await expect(setEnabled(harness.layer, false)).rejects.toThrow(
      'Extension package "sample-extension" was not found.',
    )
    expect(harness.getStoredLifecycle()).toBeNull()
  })
})
