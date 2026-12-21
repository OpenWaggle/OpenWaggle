import fs from 'node:fs/promises'
import path from 'node:path'
import { OPENWAGGLE_EXTENSION } from '@shared/constants/extensions'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as Option from 'effect/Option'
import { describe, expect, it } from 'vitest'
import { ExtensionBuildRunner } from '../../ports/extension-build-runner'
import { ExtensionLifecycleRepository } from '../../ports/extension-lifecycle-repository'
import { makeAutoBuildingExtensionManager } from '../extension-auto-build-service'
import { installExtension, uninstallExtension } from '../extension-install-service'
import { withScopeLock } from '../extension-install-scope-lock'
import {
  filesystemDiscovery,
  GLOBAL_SCOPE,
  type InstallTestLayer,
  type InstallTestSetup,
  installTestLayer,
  setupInstallTest,
  writeZip,
} from './extension-install-test-support'

/*
 * A local build can take 10 minutes and the extension folder's lock cannot be interrupted, so an
 * install or a removal reads the package without building it while it holds the lock, and the
 * build runs once the lock is released (issue #671).
 */

/** Long enough for a free lock to be taken; a held one is never released while the build waits. */
const LOCK_PROBE_MS = 250

const ID = 'build-ext'

function localBuildFiles() {
  return {
    [OPENWAGGLE_EXTENSION.MANIFEST_FILE]: `${JSON.stringify({
      manifestVersion: 1,
      id: ID,
      name: 'Built extension',
      version: '1.0.0',
      sdk: { openwaggle: '>=0.1.0 <0.2.0' },
      sourceFiles: ['src/index.ts'],
      builtArtifacts: ['dist/index.js'],
      install: { source: OPENWAGGLE_EXTENSION.INSTALL_SOURCE.LOCAL_BUILD },
      build: { command: 'build-it', outputs: ['dist/index.js'] },
    })}\n`,
    'src/index.ts': 'export const source = 1\n',
    'dist/index.js': 'export const built = 1\n',
  }
}

/** Builds that report whether the global folder's lock was free while they ran. */
function lockProbingBuilds() {
  const lockFreeDuringBuild: boolean[] = []
  const runner = ExtensionBuildRunner.of({
    run: () =>
      Effect.gen(function* () {
        const taken = yield* withScopeLock(GLOBAL_SCOPE, Effect.succeed(true)).pipe(
          Effect.timeoutOption(LOCK_PROBE_MS),
        )
        lockFreeDuringBuild.push(Option.isSome(taken))
        return { exitCode: 0, stdout: '', stderr: '' }
      }),
  })
  return { runner, lockFreeDuringBuild }
}

async function autoBuildingLayer(
  context: InstallTestSetup,
  runner: ExtensionBuildRunner['Service'],
) {
  const manager = await Effect.runPromise(
    makeAutoBuildingExtensionManager(filesystemDiscovery(context.globalRootPath)).pipe(
      Effect.provide(
        Layer.mergeAll(
          Layer.succeed(ExtensionLifecycleRepository, context.lifecycle.repository),
          Layer.succeed(ExtensionBuildRunner, runner),
        ),
      ),
    ),
  )
  return installTestLayer({ ...context, manager })
}

function run<A>(
  layer: InstallTestLayer,
  effect: Effect.Effect<A, Error, Layer.Success<InstallTestLayer>>,
) {
  return Effect.runPromise(Effect.provide(effect, layer))
}

describe('local builds and the extension folder lock', () => {
  it('builds a freshly installed extension after the lock is released', async () => {
    const context = await setupInstallTest()
    const zipPath = path.join(context.directory, 'build.zip')
    await writeZip({ zipPath, files: localBuildFiles() })
    const builds = lockProbingBuilds()
    const layer = await autoBuildingLayer(context, builds.runner)

    const installed = await run(layer, installExtension({ source: zipPath, scope: GLOBAL_SCOPE }))

    expect(installed.extension.id).toBe(ID)
    expect(builds.lockFreeDuringBuild).toEqual([true])
  })

  it('does not run a pending build while removing the extension', async () => {
    const context = await setupInstallTest()
    const zipPath = path.join(context.directory, 'build.zip')
    await writeZip({ zipPath, files: localBuildFiles() })
    const builds = lockProbingBuilds()
    const layer = await autoBuildingLayer(context, builds.runner)
    await run(layer, installExtension({ source: zipPath, scope: GLOBAL_SCOPE }))
    // New sources make the build pending again.
    await fs.writeFile(
      path.join(context.globalRootPath, ID, 'src/index.ts'),
      'export const source = 2\n',
    )

    await run(layer, uninstallExtension({ scope: GLOBAL_SCOPE, extensionId: ID }))

    // The install built once; removing ran no build.
    expect(builds.lockFreeDuringBuild).toEqual([true])
  })
})
