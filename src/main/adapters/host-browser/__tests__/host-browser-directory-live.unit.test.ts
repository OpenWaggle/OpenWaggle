import * as Effect from 'effect/Effect'
import { afterEach, describe, expect, it } from 'vitest'
import { PlatformServicesLive, platformPath } from '../../../platform/platform-services'
import { HostBrowserDirectory } from '../../../ports/host-browser-directory'
import { bindHostShellIdentityForTest } from '../../../test-support/host-shell-bindings'
import { HostBrowserDirectoryLive } from '../host-browser-directory-live'

function browserRoot() {
  return Effect.runPromise(
    Effect.gen(function* () {
      const directory = yield* HostBrowserDirectory
      return directory.root()
    }).pipe(Effect.provide(HostBrowserDirectoryLive), Effect.provide(PlatformServicesLive)),
  )
}

describe('the Host browser folder', () => {
  afterEach(() => {
    bindHostShellIdentityForTest()
  })

  it("is under the state root the Host shell's app paths name, on Electron and on Node (ADR 0090)", async () => {
    const stateRoot = platformPath().join(platformPath().sep, 'srv', 'openwaggle-host-state')
    bindHostShellIdentityForTest({ userData: () => stateRoot })

    await expect(browserRoot()).resolves.toBe(platformPath().join(stateRoot, 'host-browser'))
  })
})
