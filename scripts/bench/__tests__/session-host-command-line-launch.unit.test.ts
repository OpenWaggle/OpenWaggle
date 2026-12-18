/**
 * The measurement scripts' Host classifier (`session-host-command-line.ts`) spells out the Host's
 * launch shapes without importing `src/main`, since main's copy measures pull requests. This test
 * holds it to the launches `src/main` actually makes, so a renamed entry or launcher fails here.
 */
import { describe, expect, it } from 'vitest'
import { HOST_NODE_EXPOSE_GC_OPTION } from '../../../src/main/application-cli-arguments'
import { sessionHostLaunchCommand } from '../../../src/main/session-host/session-host-launch-command'
import { isSessionHostCommandLine } from '../session-host-command-line'

const commandLine = (launch: { readonly command: string; readonly args: readonly string[] }) =>
  [launch.command, ...launch.args].join(' ')

describe("the measurement scripts' Host classifier against src/main's launches", () => {
  it('finds the Host the desktop app starts as Node, on macOS and Linux', () => {
    for (const target of [
      {
        platform: 'darwin' as const,
        isPackaged: true,
        executablePath: '/Applications/OpenWaggle.app/Contents/MacOS/OpenWaggle',
        appPath: '/Applications/OpenWaggle.app/Contents/Resources/app.asar',
      },
      {
        platform: 'linux' as const,
        isPackaged: false,
        executablePath: '/work/node_modules/electron/dist/electron',
        appPath: '/work',
      },
    ]) {
      expect(isSessionHostCommandLine(commandLine(sessionHostLaunchCommand(target)))).toBe(true)
    }
  })

  it("tells an AppImage's launcher shell apart from the Host it runs", () => {
    const mount = '/tmp/.mount_OpenWaXYZ'
    const launch = sessionHostLaunchCommand({
      platform: 'linux',
      isPackaged: true,
      appImagePath: '/home/me/OpenWaggle.AppImage',
      executablePath: '/tmp/.mount_OpenWaABC/openwaggle',
      appPath: '/tmp/.mount_OpenWaABC/resources/app.asar',
      appImageLauncher: 'app=$1 exe=$2 entry=$3 gc=$4',
    })
    // What the launcher runs: the executable and the entry, relative to its own mount.
    const [, , , , executable, entry] = launch.args
    const host = `${mount}/${executable ?? ''} ${HOST_NODE_EXPOSE_GC_OPTION} ${mount}/${entry ?? ''}`

    expect(isSessionHostCommandLine(commandLine(launch))).toBe(false)
    expect(isSessionHostCommandLine(host)).toBe(true)
  })
})
