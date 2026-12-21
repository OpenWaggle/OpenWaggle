import path from 'node:path'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { makeFilesystemExtensionInstallRepository } from '../../adapters/filesystem-extension-install-repository'
import { ExtensionInstallRepository } from '../../ports/extension-install-repository'

const activations = vi.hoisted(() => ({ count: 0 }))

vi.mock('../extension-trusted-main-activation-service', async (importOriginal) => {
  const original =
    await importOriginal<typeof import('../extension-trusted-main-activation-service')>()
  return {
    ...original,
    activateTrustedMainExtensionsForActiveProjectSafely: () =>
      Effect.sync(() => {
        activations.count += 1
        return []
      }),
  }
})

const { installExtension, uninstallExtension, updateExtensions } =
  await import('../extension-install-service')
const { failure, GLOBAL_SCOPE, packageFiles, pathExists, runInstall, setupInstallTest, writeZip } =
  await import('./extension-install-test-support')

/** The filesystem repository, except that copying a package into place fails. */
function failingPlacement(globalRootPath: string) {
  return Layer.succeed(ExtensionInstallRepository, {
    ...makeFilesystemExtensionInstallRepository(globalRootPath),
    placePackage: () => Effect.fail(new Error('The disk is full.')),
  })
}

/** The filesystem repository, except that removing a package fails. */
function failingRemoval(globalRootPath: string) {
  return Layer.succeed(ExtensionInstallRepository, {
    ...makeFilesystemExtensionInstallRepository(globalRootPath),
    removePackage: () => Effect.fail(new Error('The folder is in use.')),
  })
}

async function installedZip() {
  const context = await setupInstallTest()
  const zipPath = path.join(context.directory, 'tool.zip')
  await writeZip({ zipPath, files: packageFiles({ id: 'tool-ext' }) })
  await runInstall(context, installExtension({ source: zipPath, scope: GLOBAL_SCOPE }))
  await writeZip({ zipPath, files: packageFiles({ id: 'tool-ext', version: '2.0.0' }) })
  activations.count = 0
  return { context, zipPath }
}

beforeEach(() => {
  activations.count = 0
})

describe('main-process code after a failed replacement', () => {
  it('starts again when an update stopped the extension and then failed', async () => {
    const { context } = await installedZip()

    const updated = await runInstall(
      context,
      updateExtensions({ scope: GLOBAL_SCOPE }).pipe(
        Effect.provide(failingPlacement(context.globalRootPath)),
      ),
    )

    expect(updated.extensions).toEqual([
      expect.objectContaining({ id: 'tool-ext', status: 'failed', message: 'The disk is full.' }),
    ])
    expect(activations.count).toBe(1)
    expect(await pathExists(path.join(context.globalRootPath, 'tool-ext'))).toBe(true)
  })

  it('starts again when an install replacing the extension failed', async () => {
    const { context, zipPath } = await installedZip()

    const message = await failure(
      runInstall(
        context,
        installExtension({ source: zipPath, scope: GLOBAL_SCOPE }).pipe(
          Effect.provide(failingPlacement(context.globalRootPath)),
        ),
      ),
    )

    expect(message).toBe('The disk is full.')
    expect(activations.count).toBe(1)
  })

  it('starts again when removing the extension failed after it stopped', async () => {
    const { context } = await installedZip()

    const message = await failure(
      runInstall(
        context,
        uninstallExtension({ scope: GLOBAL_SCOPE, extensionId: 'tool-ext' }).pipe(
          Effect.provide(failingRemoval(context.globalRootPath)),
        ),
      ),
    )

    expect(message).toBe('The folder is in use.')
    expect(activations.count).toBe(1)
    expect(await pathExists(path.join(context.globalRootPath, 'tool-ext'))).toBe(true)
  })

  it('starts nothing again after a removal that succeeded', async () => {
    const { context } = await installedZip()

    await runInstall(context, uninstallExtension({ scope: GLOBAL_SCOPE, extensionId: 'tool-ext' }))

    expect(activations.count).toBe(0)
    expect(await pathExists(path.join(context.globalRootPath, 'tool-ext'))).toBe(false)
  })

  it('starts nothing extra when a first install fails before anything was stopped', async () => {
    const context = await setupInstallTest()
    const zipPath = path.join(context.directory, 'new.zip')
    await writeZip({ zipPath, files: packageFiles({ id: 'new-ext' }) })

    await failure(
      runInstall(
        context,
        installExtension({ source: zipPath, scope: GLOBAL_SCOPE }).pipe(
          Effect.provide(failingPlacement(context.globalRootPath)),
        ),
      ),
    )

    expect(activations.count).toBe(0)
  })
})
