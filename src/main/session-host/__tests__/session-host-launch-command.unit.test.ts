import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { HOST_NODE_EXPOSE_GC_OPTION } from '../../application-cli-arguments'
import { APPIMAGE_SESSION_HOST_LAUNCHER_NAME } from '../../host-main-file'
import {
  appImageSessionHostLauncherPath,
  sessionHostLaunch,
  sessionHostLaunchCommand,
  sessionHostNodeEntryPath,
  sessionHostSafeEnvironment,
} from '../session-host-launch-command'

const RUN_AS_NODE = { ELECTRON_RUN_AS_NODE: '1' }

describe('Session Host launch command', () => {
  // The desktop app's Host runs as Node (ADR 0090): no Chromium, and so no Chromium switches.
  it.each([
    [
      'a development checkout',
      'linux',
      false,
      '/workspace/node_modules/electron/dist/electron',
      '/workspace/OpenWaggle',
    ],
    [
      'a packaged macOS app, from inside app.asar',
      'darwin',
      true,
      '/Applications/OpenWaggle.app/Contents/MacOS/OpenWaggle',
      '/Applications/OpenWaggle.app/Contents/Resources/app.asar',
    ],
    [
      'a packaged Windows app',
      'win32',
      true,
      'C:\\Program Files\\OpenWaggle\\OpenWaggle.exe',
      'C:\\Program Files\\OpenWaggle\\resources\\app.asar',
    ],
  ] as const)(
    'starts the Node entry with Electron as Node for %s',
    (_label, platform, isPackaged, executablePath, appPath) => {
      expect(
        sessionHostLaunchCommand({
          platform,
          isPackaged,
          executablePath,
          appPath,
        }),
      ).toEqual({
        command: executablePath,
        args: [HOST_NODE_EXPOSE_GC_OPTION, sessionHostNodeEntryPath(appPath, platform)],
        environment: RUN_AS_NODE,
      })
    },
  )

  // The standalone build's Node entry (ADR 0095): Electron's switch would mean nothing to Node,
  // and an inherited APPIMAGE must not send its Host through an AppImage launcher.
  it('starts the Node entry with Node itself when the launching process runs on Node', () => {
    const appPath = '/home/someone/.local/lib/openwaggle/host/current/app'
    expect(
      sessionHostLaunchCommand({
        platform: 'linux',
        isPackaged: true,
        executablePath: '/home/someone/.local/lib/openwaggle/host/current/node/bin/node',
        appPath,
        appImagePath: '/opt/OpenWaggle.AppImage',
        onNode: true,
      }),
    ).toEqual({
      command: '/home/someone/.local/lib/openwaggle/host/current/node/bin/node',
      args: [HOST_NODE_EXPOSE_GC_OPTION, sessionHostNodeEntryPath(appPath, 'linux')],
      environment: {},
    })
  })

  it('reads the AppImage launcher beside app.asar, and only for a packaged AppImage', () => {
    const appImage = {
      platform: 'linux' as const,
      isPackaged: true,
      appPath: '/tmp/.mount_openwaggle/resources/app.asar',
      appImagePath: '/opt/OpenWaggle.AppImage',
    }

    expect(appImageSessionHostLauncherPath(appImage)).toBe(
      '/tmp/.mount_openwaggle/resources/appimage-session-host.sh',
    )
    expect(appImageSessionHostLauncherPath({ ...appImage, isPackaged: false })).toBeUndefined()
    expect(appImageSessionHostLauncherPath({ ...appImage, platform: 'darwin' })).toBeUndefined()
  })

  it('refuses an AppImage launch built without its launcher', () => {
    expect(() =>
      sessionHostLaunchCommand({
        platform: 'linux',
        isPackaged: true,
        executablePath: '/tmp/.mount_openwaggle/openwaggle',
        appPath: '/tmp/.mount_openwaggle/resources/app.asar',
        appImagePath: '/opt/OpenWaggle.AppImage',
      }),
    ).toThrow('AppImage Host launcher not read')
  })

  it('joins a Windows entry with backslashes, as the boot shim builds it as text', () => {
    expect(
      sessionHostNodeEntryPath('C:\\Program Files\\OpenWaggle\\resources\\app.asar', 'win32'),
    ).toBe('C:\\Program Files\\OpenWaggle\\resources\\app.asar\\out\\main\\host-boot.js')
  })

  it('finds the Node entry in the app path', () => {
    expect(sessionHostNodeEntryPath('/workspace/OpenWaggle')).toBe(
      path.join('/workspace/OpenWaggle', 'out', 'main', 'host-boot.js'),
    )
  })

  it('starts a packaged AppImage Host from a mount of its own, through the launcher script', () => {
    expect(
      sessionHostLaunchCommand({
        platform: 'linux',
        isPackaged: true,
        executablePath: '/tmp/.mount_openwaggle/openwaggle',
        appPath: '/tmp/.mount_openwaggle/resources/app.asar',
        appImagePath: '/opt/OpenWaggle.AppImage',
        appImageLauncher: 'the launcher text',
      }),
    ).toEqual({
      command: '/bin/sh',
      args: [
        '-c',
        'the launcher text',
        APPIMAGE_SESSION_HOST_LAUNCHER_NAME,
        '/opt/OpenWaggle.AppImage',
        'openwaggle',
        'resources/app.asar/out/main/host-boot.js',
        HOST_NODE_EXPOSE_GC_OPTION,
      ],
      environment: {},
    })
  })

  it('starts an unpackaged Linux checkout with an APPIMAGE variable directly', () => {
    expect(
      sessionHostLaunchCommand({
        platform: 'linux',
        isPackaged: false,
        executablePath: '/workspace/node_modules/electron/dist/electron',
        appPath: '/workspace/OpenWaggle',
        appImagePath: '/opt/OpenWaggle.AppImage',
      }).command,
    ).toBe('/workspace/node_modules/electron/dist/electron')
  })

  it('adds Electron as Node to the child environment, which strips an inherited one', () => {
    const command = sessionHostLaunchCommand({
      platform: 'darwin',
      isPackaged: true,
      executablePath: '/Applications/OpenWaggle.app/Contents/MacOS/OpenWaggle',
      appPath: '/Applications/OpenWaggle.app/Contents/Resources/app.asar',
    })
    const safe = sessionHostSafeEnvironment({ ELECTRON_RUN_AS_NODE: '1', HOME: '/home/me' }, '/bin')

    expect(safe).not.toHaveProperty('ELECTRON_RUN_AS_NODE')
    expect(sessionHostLaunch(command, safe)).toEqual({
      command: command.command,
      args: command.args,
      environment: { HOME: '/home/me', PATH: '/bin', ELECTRON_RUN_AS_NODE: '1' },
    })
  })

  // PR #640 review 3: the AppImage launcher reads mountinfo from this variable in its tests.
  it("keeps the AppImage launcher's test mountinfo out of the Host's environment", () => {
    const safe = sessionHostSafeEnvironment(
      { OPENWAGGLE_TEST_MOUNTINFO: '/tmp/fake-mountinfo', HOME: '/home/me' },
      '/bin',
    )

    expect(safe).toEqual({ HOME: '/home/me', PATH: '/bin' })
  })
})
