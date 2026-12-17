import { describe, expect, it, vi } from 'vitest'
import { HOST_NODE_EXPOSE_GC_OPTION } from '../../application-cli-arguments'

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

import { currentSessionHostLaunchCommand } from '../local-session-host-launcher'
import { sessionHostNodeEntryPath } from '../session-host-launch-command'

/*
 * QA starts the GUI with Chromium's --use-mock-keychain (and --password-store=basic on Linux) so
 * no credential prompt reaches the maintainer's screen. A Host that runs as Node has no keychain
 * (its secrets are sealed with its own key, ADR 0090), so no Host launch takes the switches.
 */
describe('Session Host inherited credential store switches', () => {
  it("starts the GUI's own Host as Node whatever credential switches the GUI has", async () => {
    mocks.switches.set('use-mock-keychain', '')
    mocks.switches.set('password-store', 'basic')
    try {
      await expect(currentSessionHostLaunchCommand()).resolves.toEqual({
        command: process.execPath,
        args: [HOST_NODE_EXPOSE_GC_OPTION, sessionHostNodeEntryPath('/workspace/OpenWaggle')],
        environment: { ELECTRON_RUN_AS_NODE: '1' },
      })
    } finally {
      mocks.switches.clear()
    }
  })
})
