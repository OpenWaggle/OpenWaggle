import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  applicationCliArguments,
  HOST_EXPOSE_GC_SWITCH,
  HOST_NODE_EXPOSE_GC_OPTION,
} from '../../application-cli-arguments'
import {
  sessionHostLaunch,
  sessionHostLaunchCommand,
  sessionHostLaunchCommandFor,
  type SessionHostLaunchSwitches,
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
          parentNoSandbox: true,
          parentUseMockKeychain: true,
          parentPasswordStore: 'basic',
          parentDisplaySwitches: ['--ozone-platform=x11'],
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

  it('launches a packaged Linux Host from the stable AppImage mount source', () => {
    expect(
      sessionHostLaunchCommand({
        platform: 'linux',
        isPackaged: true,
        executablePath: '/tmp/.mount_openwaggle/openwaggle',
        appPath: '/tmp/.mount_openwaggle/resources/app.asar',
        appImagePath: '/opt/OpenWaggle.AppImage',
      }),
    ).toEqual({
      command: '/opt/OpenWaggle.AppImage',
      args: [HOST_EXPOSE_GC_SWITCH, 'session-host-internal'],
      environment: {},
    })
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

/**
 * A Linux desktop whose native Wayland (or GPU) stack is broken starts the app with Chromium's
 * display-backend switches; the detached Host is the same Electron runtime and needs them too
 * (Ubuntu 26.04 Wayland + Vulkan report, beta.43). Without the forwarding the Host dies on the
 * backend the user escaped, and the GUI shows its startup-timeout screen.
 */
function switchesOf(values: Readonly<Record<string, string>>) {
  const commandLine = {
    hasSwitch: (name: string) => name in values,
    getSwitchValue: (name: string) => values[name] ?? '',
  } satisfies SessionHostLaunchSwitches
  return commandLine
}

describe('Session Host inherited Linux display backend switches', () => {
  const packagedAppImage = {
    platform: 'linux' as const,
    isPackaged: true,
    executablePath: '/tmp/.mount_openwaggle/openwaggle',
    appPath: '/tmp/.mount_openwaggle/resources/app.asar',
    appImagePath: '/opt/OpenWaggle.AppImage',
  }

  it("forwards the GUI's --ozone-platform to the Host", () => {
    expect(
      sessionHostLaunchCommandFor({
        ...packagedAppImage,
        commandLine: switchesOf({ 'ozone-platform': 'x11' }),
      }),
    ).toEqual({
      command: '/opt/OpenWaggle.AppImage',
      args: [HOST_EXPOSE_GC_SWITCH, '--ozone-platform=x11', 'session-host-internal'],
      environment: {},
    })
  })

  it.each([
    ['an --ozone-platform-hint', { 'ozone-platform-hint': 'auto' }, ['--ozone-platform-hint=auto']],
    [
      'an --ozone-platform with --disable-gpu',
      { 'ozone-platform': 'x11', 'disable-gpu': '' },
      ['--ozone-platform=x11', '--disable-gpu'],
    ],
  ])('forwards %s to the Host', (_label, values, expectedSwitches) => {
    const { command, args } = sessionHostLaunchCommandFor({
      ...packagedAppImage,
      commandLine: switchesOf(values),
    })

    expect(command).toBe('/opt/OpenWaggle.AppImage')
    expect(args).toEqual([HOST_EXPOSE_GC_SWITCH, ...expectedSwitches, 'session-host-internal'])
  })

  it('reads the switches from the parsed command line, not from the process arguments', () => {
    // `openwaggle run -- --disable-gpu` is a legitimate invocation whose prompt word reads like a
    // switch; scanning the process arguments would let that payload change the Host's GPU state.
    const originalArgv = process.argv
    process.argv = ['/opt/OpenWaggle.AppImage', 'run', '--', '--disable-gpu']
    try {
      expect(
        sessionHostLaunchCommandFor({ ...packagedAppImage, commandLine: switchesOf({}) }).args,
      ).toEqual([HOST_EXPOSE_GC_SWITCH, 'session-host-internal'])
    } finally {
      process.argv = originalArgv
    }
  })

  it('drops the display switches from a Host that runs as Node, which has no display', () => {
    expect(
      sessionHostLaunchCommandFor({
        platform: 'linux',
        isPackaged: false,
        executablePath: '/workspace/node_modules/electron/dist/electron',
        appPath: '/workspace/OpenWaggle',
        commandLine: switchesOf({ 'ozone-platform': 'x11', 'disable-gpu': '' }),
      }).args,
    ).toEqual([HOST_NODE_EXPOSE_GC_OPTION, sessionHostNodeEntryPath('/workspace/OpenWaggle')])
  })

  it("does not forward an Ozone value the Host's parser would reject", () => {
    const { args } = sessionHostLaunchCommandFor({
      ...packagedAppImage,
      commandLine: switchesOf({ 'ozone-platform': 'x11;rm -rf' }),
    })

    // A forwarded value outside applicationCliArguments' recognized charset would be a usage
    // error before session-host-internal and kill the Host at parse time (the #499 failure mode).
    expect(args).toEqual([HOST_EXPOSE_GC_SWITCH, 'session-host-internal'])
  })

  it('still routes the forwarded AppImage launch to the Host', () => {
    const launch = sessionHostLaunchCommandFor({
      ...packagedAppImage,
      commandLine: switchesOf({ 'ozone-platform': 'x11', 'disable-gpu': '' }),
    })

    expect(applicationCliArguments([launch.command, ...launch.args], { isPackaged: true })).toEqual(
      ['session-host-internal'],
    )
  })
})
