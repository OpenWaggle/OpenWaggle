import { describe, expect, it } from 'vitest'
import { makeNodeChildScriptRuntime } from '../../adapters/node-host/node-child-script-runtime'
import { HOST_NODE_EXPOSE_GC_OPTION } from '../../application-cli-arguments'
import { bindHostChildScriptRuntime } from '../../host-shell/child-runtime'
import { bindHostShellIdentityForTest } from '../../test-support/host-shell-bindings'
import { currentSessionHostLaunchCommand } from '../local-session-host-launcher'

// ADR 0095: the standalone build's `openwaggle` runs on Node, which runs the Host as it is.
describe('a Session Host launch from a process on Node', () => {
  it('runs the Host on the same Node, without Electron as Node', async () => {
    bindHostShellIdentityForTest({ isPackaged: true })
    bindHostChildScriptRuntime(
      makeNodeChildScriptRuntime({ executablePath: process.execPath, electronVersion: undefined }),
    )

    await expect(currentSessionHostLaunchCommand()).resolves.toEqual({
      command: process.execPath,
      args: [HOST_NODE_EXPOSE_GC_OPTION, expect.stringMatching(/host-boot\.js$/u)],
      environment: {},
    })
  })
})
