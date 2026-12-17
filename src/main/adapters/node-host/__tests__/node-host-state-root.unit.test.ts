import { PlatformServicesLive } from '../../../platform/platform-services'
import * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'
import { makeHostStateRootPaths } from '../node-host-state-root'

function paths(input: Parameters<typeof makeHostStateRootPaths>[0]) {
  return Effect.runSync(makeHostStateRootPaths(input).pipe(Effect.provide(PlatformServicesLive)))
}

const BASE = {
  homeDirectory: '/home/ada',
  devProductName: null,
  mainDirectory: '/opt/OpenWaggle/resources/app.asar/out/main',
} as const

describe('the Host state root outside Electron (ADR 0090)', () => {
  // The directories Electron's app.getPath gives the same build, so the app's Host and a Host
  // started outside Electron share one profile.
  it.each([
    {
      platform: 'darwin',
      userData: '/home/ada/Library/Application Support/openwaggle',
      logs: '/home/ada/Library/Logs/openwaggle',
    },
    {
      platform: 'linux',
      userData: '/home/ada/.config/openwaggle',
      logs: '/home/ada/.config/openwaggle/logs',
    },
    {
      platform: 'win32',
      userData: '/home/ada/AppData/Roaming/openwaggle',
      logs: '/home/ada/AppData/Roaming/openwaggle/logs',
    },
  ] as const)('resolves $platform the way Electron does', ({ platform, userData, logs }) => {
    const resolved = paths({ ...BASE, platform })
    expect(resolved.userData()).toBe(userData)
    expect(resolved.logs()).toBe(logs)
    expect(resolved.appRoot()).toBe('/opt/OpenWaggle/resources/app.asar')
  })

  it('follows XDG_CONFIG_HOME and APPDATA', () => {
    expect(paths({ ...BASE, platform: 'linux', xdgConfigHome: '/xdg' }).userData()).toBe(
      '/xdg/openwaggle',
    )
    expect(paths({ ...BASE, platform: 'win32', appData: '/roaming' }).userData()).toBe(
      '/roaming/openwaggle',
    )
  })

  it('names a Dev build after its product, never the release profile (ADR 0032)', () => {
    const resolved = paths({ ...BASE, platform: 'linux', devProductName: 'OpenWaggle Dev (x)' })
    expect(resolved.userData()).toBe('/home/ada/.config/OpenWaggle Dev (x)')
  })

  it('keeps a relocated profile and its logs together, and treats the default as no override', () => {
    const relocated = paths({ ...BASE, platform: 'darwin', userDataOverride: '/qa/profile' })
    expect(relocated.userData()).toBe('/qa/profile')
    expect(relocated.logs()).toBe('/qa/profile/logs')

    // The desktop app names its own default profile when it launches the Host (ADR 0037).
    const named = paths({
      ...BASE,
      platform: 'darwin',
      userDataOverride: '/home/ada/Library/Application Support/openwaggle',
    })
    expect(named.logs()).toBe('/home/ada/Library/Logs/openwaggle')
  })
})
