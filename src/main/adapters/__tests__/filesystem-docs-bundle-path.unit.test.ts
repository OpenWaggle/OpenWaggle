import path from 'node:path'
import * as Effect from 'effect/Effect'
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { bindHostShellIdentityForTest } from '../../test-support/host-shell-bindings'
import { DocsBundleService } from '../../ports/docs-bundle-service'
import { FilesystemDocsBundleLive } from '../filesystem-docs-bundle-service'

function bundlePath() {
  return Effect.runPromise(
    Effect.provide(
      Effect.flatMap(DocsBundleService, (docs) => docs.getBundlePath()),
      FilesystemDocsBundleLive,
    ),
  )
}

afterEach(() => {
  bindHostShellIdentityForTest()
  vi.restoreAllMocks()
})

describe('the installed docs bundle', () => {
  it("is in the checkout's build folder when unpackaged, wherever the Host was started", async () => {
    const checkout = path.resolve('/checkouts/openwaggle')
    bindHostShellIdentityForTest({ appRoot: checkout, isPackaged: false })
    // A Host the CLI started in a project keeps the project as its working directory.
    vi.spyOn(process, 'cwd').mockReturnValue(path.resolve('/work/project'))

    await expect(bundlePath()).resolves.toBe(path.join(checkout, 'build', 'openwaggle-docs'))
  })

  it('is in the resources folder beside the app archive when packaged, without Electron', async () => {
    const resources = path.resolve('/Applications/OpenWaggle.app/Contents/Resources')
    bindHostShellIdentityForTest({ appRoot: path.join(resources, 'app.asar'), isPackaged: true })
    // A Host that runs as plain Node has no `process.resourcesPath`.
    const electronResources = Object.getOwnPropertyDescriptor(process, 'resourcesPath')
    Object.defineProperty(process, 'resourcesPath', { value: undefined, configurable: true })
    onTestFinished(() => {
      if (electronResources) Object.defineProperty(process, 'resourcesPath', electronResources)
      else Reflect.deleteProperty(process, 'resourcesPath')
    })
    vi.spyOn(process, 'cwd').mockReturnValue(path.resolve('/work/project'))

    await expect(bundlePath()).resolves.toBe(path.join(resources, 'openwaggle-docs'))
  })
})
