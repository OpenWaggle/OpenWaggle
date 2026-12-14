import { describe, expect, it, vi } from 'vitest'
import {
  applicationCliArguments,
  HOST_EXPOSE_GC_SWITCH,
  HOST_NODE_EXPOSE_GC_OPTION,
} from '../../application-cli-arguments'

const mocks = vi.hoisted(() => ({ switches: new Map<string, string>() }))

vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getAppPath: () => '/workspace/OpenWaggle',
    commandLine: {
      hasSwitch: (name: string) => mocks.switches.has(name),
      getSwitchValue: (name: string) => mocks.switches.get(name) ?? '',
    },
  },
}))

import {
  currentSessionHostLaunchCommand,
  sessionHostLaunchCommand,
} from '../local-session-host-launcher'
import { sessionHostNodeEntryPath } from '../session-host-launch-command'

const devLaunch = {
  isPackaged: false,
  executablePath: '/opt/electron',
  appPath: '/workspace/OpenWaggle',
}

/*
 * QA starts the GUI with Chromium's --use-mock-keychain (and --password-store=basic on Linux) so
 * no credential prompt reaches the maintainer's screen. A Host that runs as Node has no keychain
 * (its secrets are sealed with its own key, ADR 0084), so only an AppImage's Electron Host, which
 * still reads them, keeps the switches.
 */
describe('Session Host inherited credential store switches', () => {
  it.each(['darwin', 'linux', 'win32'] as const)(
    'drops them from a Host that runs as Node on %s',
    (platform) => {
      expect(
        sessionHostLaunchCommand({
          ...devLaunch,
          platform,
          parentUseMockKeychain: true,
          parentPasswordStore: 'basic',
        }).args,
      ).toEqual([HOST_NODE_EXPOSE_GC_OPTION, sessionHostNodeEntryPath('/workspace/OpenWaggle')])
    },
  )

  it('keeps the switches through the stable AppImage executable', () => {
    const launch = sessionHostLaunchCommand({
      platform: 'linux',
      isPackaged: true,
      executablePath: '/tmp/.mount_openwaggle/openwaggle',
      appPath: '/tmp/.mount_openwaggle/resources/app.asar',
      appImagePath: '/opt/OpenWaggle.AppImage',
      parentNoSandbox: true,
      parentUseMockKeychain: true,
      parentPasswordStore: 'basic',
    })

    expect(launch).toEqual({
      command: '/opt/OpenWaggle.AppImage',
      args: [
        HOST_EXPOSE_GC_SWITCH,
        '--no-sandbox',
        '--use-mock-keychain',
        '--password-store=basic',
        'session-host-internal',
      ],
      environment: {},
    })
    expect(applicationCliArguments([launch.command, ...launch.args], { isPackaged: true })).toEqual(
      ['session-host-internal'],
    )
  })

  it("starts the GUI's own Host as Node whatever credential switches the GUI has", () => {
    mocks.switches.set('use-mock-keychain', '')
    mocks.switches.set('password-store', 'basic')
    try {
      expect(currentSessionHostLaunchCommand()).toEqual({
        command: process.execPath,
        args: [HOST_NODE_EXPOSE_GC_OPTION, sessionHostNodeEntryPath('/workspace/OpenWaggle')],
        environment: { ELECTRON_RUN_AS_NODE: '1' },
      })
    } finally {
      mocks.switches.clear()
    }
  })
})
