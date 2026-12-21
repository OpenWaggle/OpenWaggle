import { OPENWAGGLE_EXTENSION } from '@shared/constants/extensions'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { describe, expect, it } from 'vitest'
import { ExtensionBuildRunnerError, ExtensionLifecycleRepositoryError } from '../../errors'
import type { DiscoveredExtensionPackage, ExtensionLifecycleState } from '../../extensions/types'
import { ExtensionBuildRunner } from '../../ports/extension-build-runner'
import { ExtensionLifecycleRepository } from '../../ports/extension-lifecycle-repository'
import { makeAutoBuildingExtensionManager } from '../extension-auto-build-service'

/*
 * ADR 0096: a package that must be built on this computer builds when it is found with sources
 * no build has run for yet, with no approval step.
 */

const PROJECT_PATH = '/tmp/project'
const PROJECT_SCOPE = {
  kind: OPENWAGGLE_EXTENSION.SCOPE.PROJECT_KIND,
  projectPath: PROJECT_PATH,
} as const

const ARTIFACT_MISSING = {
  severity: 'error',
  code: 'built-artifact-missing',
  message: 'Declared built artifact does not exist.',
  path: 'dist/index.js',
} as const

function localBuildPackage(
  overrides: Partial<Pick<DiscoveredExtensionPackage, 'contentHash' | 'diagnostics'>> & {
    readonly inputHash?: string
  } = {},
) {
  return {
    id: 'sample-extension',
    scope: PROJECT_SCOPE,
    packagePath: '/tmp/project/.openwaggle/extensions/sample-extension',
    manifestPath: '/tmp/project/.openwaggle/extensions/sample-extension/openwaggle.extension.json',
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
      inputHash: overrides.inputHash ?? 'build-input-hash',
    },
    contentHash: overrides.contentHash === undefined ? 'abcdef' : overrides.contentHash,
    sdkCompatibility: {
      hostVersion: OPENWAGGLE_EXTENSION.SDK_VERSION,
      requiredRange: '>=0.1.0 <0.2.0',
      compatible: true,
    },
    diagnostics: overrides.diagnostics ?? [],
  } satisfies DiscoveredExtensionPackage
}

type BuildOutcome = 'succeeds' | 'fails' | 'runner-error'

function makeHarness(input: {
  /** What discovery finds before the build runs. */
  readonly before: DiscoveredExtensionPackage
  /** What discovery finds after the build ran; the same package when left out. */
  readonly after?: DiscoveredExtensionPackage
  readonly lifecycle?: ExtensionLifecycleState | null
  readonly lifecycleReadFails?: boolean
  readonly outcome?: BuildOutcome
}) {
  let current = input.before
  let storedLifecycle = input.lifecycle ?? null
  const commands: string[] = []
  const outcome = input.outcome ?? 'succeeds'
  const discovery = { listPackages: () => Effect.sync(() => [current]) }
  const layer = Layer.mergeAll(
    Layer.succeed(ExtensionBuildRunner, {
      run: ({ command }) =>
        Effect.suspend(() => {
          commands.push(command)
          current = input.after ?? current
          if (outcome === 'runner-error') {
            return Effect.fail(
              new ExtensionBuildRunnerError({ operation: 'run', cause: new Error('spawn failed') }),
            )
          }
          return Effect.succeed({
            exitCode: outcome === 'succeeds' ? 0 : 1,
            stdout: 'build stdout',
            stderr: outcome === 'succeeds' ? '' : 'build stderr',
          })
        }),
    }),
    Layer.succeed(ExtensionLifecycleRepository, {
      get: () =>
        input.lifecycleReadFails === true
          ? Effect.fail(
              new ExtensionLifecycleRepositoryError({
                operation: 'get',
                cause: new Error('database is locked'),
              }),
            )
          : Effect.sync(() => storedLifecycle),
      list: () => Effect.sync(() => (storedLifecycle ? [storedLifecycle] : [])),
      upsert: (state) =>
        Effect.sync(() => {
          storedLifecycle = state
        }),
    }),
  )

  const listPackages = () =>
    Effect.runPromise(
      Effect.gen(function* () {
        const manager = yield* makeAutoBuildingExtensionManager(discovery)
        return yield* manager.listPackages({ projectPath: PROJECT_PATH })
      }).pipe(Effect.provide(layer)),
    )

  return {
    listPackages,
    commands: () => commands,
    lifecycle: () => storedLifecycle,
    setFound: (extensionPackage: DiscoveredExtensionPackage) => {
      current = extensionPackage
    },
  }
}

const unbuilt = localBuildPackage({ contentHash: null, diagnostics: [ARTIFACT_MISSING] })
const built = localBuildPackage()

describe('makeAutoBuildingExtensionManager', () => {
  it('builds a found package with no lifecycle record and answers with the built package', async () => {
    const harness = makeHarness({ before: unbuilt, after: built })

    const packages = await harness.listPackages()

    expect(harness.commands()).toEqual(['pnpm build'])
    expect(packages).toEqual([built])
    expect(harness.lifecycle()).toMatchObject({
      enabled: true,
      builtInputHash: 'build-input-hash',
      buildStatus: OPENWAGGLE_EXTENSION.BUILD_RUN_STATUS.SUCCEEDED,
      diagnostics: [],
    })
    expect(harness.lifecycle()?.buildLog).toContain('build stdout')
  })

  it('does not build again while the sources are unchanged', async () => {
    const harness = makeHarness({ before: unbuilt, after: built })

    await harness.listPackages()
    await harness.listPackages()

    expect(harness.commands()).toEqual(['pnpm build'])
  })

  it('records a failed build and does not run it again until the sources change', async () => {
    const harness = makeHarness({ before: unbuilt, outcome: 'fails' })

    await harness.listPackages()
    await harness.listPackages()

    expect(harness.commands()).toEqual(['pnpm build'])
    expect(harness.lifecycle()).toMatchObject({
      builtInputHash: 'build-input-hash',
      buildStatus: OPENWAGGLE_EXTENSION.BUILD_RUN_STATUS.FAILED,
      diagnostics: [expect.objectContaining({ code: 'build-failed', severity: 'error' })],
    })
    expect(harness.lifecycle()?.buildLog).toContain('build stderr')

    harness.setFound(
      localBuildPackage({
        contentHash: null,
        diagnostics: [ARTIFACT_MISSING],
        inputHash: 'changed-input-hash',
      }),
    )
    await harness.listPackages()

    expect(harness.commands()).toEqual(['pnpm build', 'pnpm build'])
  })

  it('records a build that exits cleanly but leaves invalid artifacts as failed', async () => {
    const harness = makeHarness({ before: unbuilt })

    await harness.listPackages()

    expect(harness.lifecycle()).toMatchObject({
      buildStatus: OPENWAGGLE_EXTENSION.BUILD_RUN_STATUS.FAILED,
      diagnostics: [expect.objectContaining({ code: 'build-artifacts-invalid' })],
    })
  })

  it('records a build runner that cannot start as a failed build', async () => {
    const harness = makeHarness({ before: unbuilt, outcome: 'runner-error' })

    await harness.listPackages()

    expect(harness.lifecycle()).toMatchObject({
      buildStatus: OPENWAGGLE_EXTENSION.BUILD_RUN_STATUS.FAILED,
    })
    expect(harness.lifecycle()?.buildLog).toContain('spawn failed')
  })

  it('never builds an extension the person turned off', async () => {
    const harness = makeHarness({
      before: unbuilt,
      after: built,
      lifecycle: {
        extensionId: 'sample-extension',
        scope: PROJECT_SCOPE,
        enabled: false,
        builtInputHash: null,
        buildStatus: OPENWAGGLE_EXTENSION.BUILD_RUN_STATUS.NOT_RUN,
        buildLog: null,
        loadFailedContentHash: null,
        diagnostics: [],
        installedAt: 1000,
        updatedAt: 2000,
      },
    })

    const packages = await harness.listPackages()

    expect(harness.commands()).toEqual([])
    expect(packages).toEqual([unbuilt])
  })

  it('does not build when the lifecycle record cannot be read', async () => {
    const harness = makeHarness({ before: unbuilt, after: built, lifecycleReadFails: true })

    await harness.listPackages()

    expect(harness.commands()).toEqual([])
  })
})
