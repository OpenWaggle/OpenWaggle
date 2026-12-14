import { describe, expect, it } from 'vitest'
import { APPIMAGE_SESSION_HOST_SCRIPT } from '../appimage-session-host-launch'
import { sessionHostLaunchCommand } from '../session-host-launch-command'

/**
 * Restricted Linux environments may start the GUI with Chromium's --no-sandbox. The Host runs as
 * Node (ADR 0084), which has no Chromium sandbox and would refuse the switch as an unknown option,
 * so no Host launch carries it, an AppImage's included.
 */
describe('Session Host inherited Linux sandbox policy', () => {
  it.each([false, true])(
    'starts a Host as Node without the switch when packaged=%s',
    (isPackaged) => {
      const launch = sessionHostLaunchCommand({
        platform: 'linux',
        isPackaged,
        executablePath: '/opt/electron',
        appPath: '/workspace/OpenWaggle',
      })

      expect(launch.args).not.toContain('--no-sandbox')
      expect(launch.environment).toEqual({ ELECTRON_RUN_AS_NODE: '1' })
    },
  )

  it("starts an AppImage's Host as Node, with no Chromium switch or internal command", () => {
    const launch = sessionHostLaunchCommand({
      platform: 'linux',
      isPackaged: true,
      executablePath: '/tmp/.mount_openwaggle/openwaggle',
      appPath: '/tmp/.mount_openwaggle/resources/app.asar',
      appImagePath: '/opt/OpenWaggle.AppImage',
    })

    expect(launch.args).not.toContain('--no-sandbox')
    expect(launch.args).not.toContain('session-host-internal')
    expect(APPIMAGE_SESSION_HOST_SCRIPT).toContain('ELECTRON_RUN_AS_NODE=1')
    expect(APPIMAGE_SESSION_HOST_SCRIPT).not.toContain('--no-sandbox')
  })
})
