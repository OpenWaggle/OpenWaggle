import { describe, expect, it } from 'vitest'
import { applicationCliArguments, HOST_EXPOSE_GC_SWITCH } from '../../application-cli-arguments'
import { sessionHostLaunchCommand } from '../local-session-host-launcher'

describe('Session Host inherited Linux sandbox policy', () => {
  it.each([false, true])(
    'drops the parent switch from a Host that runs as Node when packaged=%s',
    (isPackaged) => {
      const launch = sessionHostLaunchCommand({
        platform: 'linux',
        isPackaged,
        executablePath: '/opt/electron',
        appPath: '/workspace/OpenWaggle',
        parentNoSandbox: true,
      })

      // Node has no Chromium sandbox, and would refuse the switch as an unknown option.
      expect(launch.args).not.toContain('--no-sandbox')
      expect(launch.environment).toEqual({ ELECTRON_RUN_AS_NODE: '1' })
    },
  )

  it('preserves an explicit parent switch through the stable AppImage executable', () => {
    const launch = sessionHostLaunchCommand({
      platform: 'linux',
      isPackaged: true,
      executablePath: '/tmp/.mount_openwaggle/openwaggle',
      appPath: '/tmp/.mount_openwaggle/resources/app.asar',
      appImagePath: '/opt/OpenWaggle.AppImage',
      parentNoSandbox: true,
    })

    expect(launch).toEqual({
      command: '/opt/OpenWaggle.AppImage',
      args: [HOST_EXPOSE_GC_SWITCH, '--no-sandbox', 'session-host-internal'],
      environment: {},
    })
    expect(applicationCliArguments([launch.command, ...launch.args], { isPackaged: true })).toEqual(
      ['session-host-internal'],
    )
  })

  it('does not disable the sandbox of an AppImage Host by default', () => {
    expect(
      sessionHostLaunchCommand({
        platform: 'linux',
        isPackaged: true,
        executablePath: '/tmp/.mount_openwaggle/openwaggle',
        appPath: '/tmp/.mount_openwaggle/resources/app.asar',
        appImagePath: '/opt/OpenWaggle.AppImage',
      }).args,
    ).toEqual([HOST_EXPOSE_GC_SWITCH, 'session-host-internal'])
  })
})
