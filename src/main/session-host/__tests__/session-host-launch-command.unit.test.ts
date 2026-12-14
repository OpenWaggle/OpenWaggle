import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { HOST_NODE_EXPOSE_GC_OPTION } from '../../application-cli-arguments'
import { APPIMAGE_SESSION_HOST_LAUNCHER_NAME } from '../../host-main-file'
import {
  sessionHostLaunch,
  sessionHostLaunchCommand,
  sessionHostNodeEntryPath,
  sessionHostSafeEnvironment,
} from '../session-host-launch-command'

const RUN_AS_NODE = { ELECTRON_RUN_AS_NODE: '1' }

describe('Session Host launch command', () => {
  // The desktop app's Host runs as Node (ADR 0084): no Chromium, and so no Chromium switches.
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
        args: [HOST_NODE_EXPOSE_GC_OPTION, sessionHostNodeEntryPath(appPath)],
        environment: RUN_AS_NODE,
      })
    },
  )

  it('finds the Node entry in the app path', () => {
    expect(sessionHostNodeEntryPath('/workspace/OpenWaggle')).toBe(
      path.join('/workspace/OpenWaggle', 'out', 'main', 'host-main.js'),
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
        readLauncher: (filePath) => `launcher read from ${filePath}`,
      }),
    ).toEqual({
      command: '/bin/sh',
      args: [
        '-c',
        'launcher read from /tmp/.mount_openwaggle/resources/appimage-session-host.sh',
        APPIMAGE_SESSION_HOST_LAUNCHER_NAME,
        '/opt/OpenWaggle.AppImage',
        'openwaggle',
        'resources/app.asar/out/main/host-main.js',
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
})
