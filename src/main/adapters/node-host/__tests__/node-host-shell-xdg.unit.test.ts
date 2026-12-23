import * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'
import { PlatformServicesLive } from '../../../platform/platform-services'
import { dropIgnoredXdgBaseFolders } from '../../platform/xdg-base-folder'
import { nodeHostXdgFolders } from '../node-host-shell'
import { makeHostStateRootPaths } from '../node-host-state-root'

const HOME = '/home/ada'

/**
 * Electron's `app.getPath('appData')` on Linux: Chromium's `GetXDGDirectory`
 * (base/nix/xdg_util.cc:44-55 in Chromium 156.0.8078.129, the one Electron 45.6.1 ships) takes
 * any non-empty XDG_CONFIG_HOME as it is, a relative one included, and otherwise uses ~/.config.
 */
function electronLinuxAppData(environment: NodeJS.ProcessEnv) {
  return environment.XDG_CONFIG_HOME || `${HOME}/.config`
}

describe('the Node Host shell XDG folders (ADR 0090)', () => {
  it('passes an absolute XDG_CONFIG_HOME and XDG_DATA_HOME on', () => {
    expect(
      nodeHostXdgFolders({ XDG_CONFIG_HOME: '/srv/ada/config', XDG_DATA_HOME: '/srv/ada/data' }),
    ).toEqual({
      config: { xdgConfigHome: '/srv/ada/config' },
      data: { xdgDataHome: '/srv/ada/data' },
    })
  })

  it('treats an unset, empty or relative one as unset, as the server CLI does', () => {
    for (const value of [undefined, '', 'config', './config', '~/.config']) {
      expect(nodeHostXdgFolders({ XDG_CONFIG_HOME: value, XDG_DATA_HOME: value }), value).toEqual({
        config: {},
        data: {},
      })
    }
  })

  // #712: Electron used a relative XDG_CONFIG_HOME under its working directory, so the desktop app
  // and the standalone Host kept two profiles (ADR 0095 wants one).
  it('finds the profile the desktop app finds once its boot shim has run', () => {
    for (const value of [undefined, '', 'config', './config', '/srv/ada/config']) {
      const standalone = Effect.runSync(
        makeHostStateRootPaths({
          platform: 'linux',
          homeDirectory: HOME,
          ...nodeHostXdgFolders({ XDG_CONFIG_HOME: value }).config,
          devProductName: null,
          mainDirectory: '/opt/OpenWaggle/resources/app.asar/out/main',
        }).pipe(Effect.provide(PlatformServicesLive)),
      )
      const desktop: NodeJS.ProcessEnv = { XDG_CONFIG_HOME: value }
      dropIgnoredXdgBaseFolders(desktop, 'linux')
      expect(`${electronLinuxAppData(desktop)}/openwaggle`, value).toBe(standalone.userData())
    }
  })
})
