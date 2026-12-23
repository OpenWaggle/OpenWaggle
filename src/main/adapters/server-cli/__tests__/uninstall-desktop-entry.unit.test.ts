import { describe, expect, it } from 'vitest'
import { runUninstallCli } from '../uninstall-cli'
import { createFakeServerSystem } from './server-cli.test-support'
import { makeDeps } from './uninstall-cli.test-support'

const APPIMAGE = '/home/ada/.local/lib/openwaggle/OpenWaggle.AppImage'
// install.sh always writes the entry here, whatever XDG_DATA_HOME says
const INSTALLER_ENTRY = '/home/ada/.local/share/applications/openwaggle.desktop'
const XDG_ENTRY = '/srv/ada/data/applications/openwaggle.desktop'

function desktopApp(files: readonly string[], xdgDataHome?: string) {
  return createFakeServerSystem({
    ...(xdgDataHome === undefined ? {} : { xdgDataHome }),
    files: {
      [APPIMAGE]: { content: 'appimage', executable: true },
      ...Object.fromEntries(files.map((file) => [file, { content: '[Desktop Entry]\n' }])),
    },
  })
}

describe('openwaggle uninstall --desktop removes the desktop entry (ADR 0095)', () => {
  it('removes the install script entry in ~/.local/share under another XDG_DATA_HOME', async () => {
    const fake = desktopApp([INSTALLER_ENTRY, XDG_ENTRY], '/srv/ada/data')
    const { deps, stdout } = makeDeps(fake.system)

    expect(await runUninstallCli(['--desktop', '--yes', '--json'], deps)).toBe(0)

    expect(fake.files.has(INSTALLER_ENTRY)).toBe(false)
    expect(fake.files.has(XDG_ENTRY)).toBe(false)
    expect(JSON.parse(stdout())).toMatchObject({
      result: { removedPaths: expect.arrayContaining([INSTALLER_ENTRY, XDG_ENTRY]) },
    })
  })

  it('removes the one entry once when XDG_DATA_HOME is the default', async () => {
    const fake = desktopApp([INSTALLER_ENTRY])
    const { deps } = makeDeps(fake.system)

    expect(await runUninstallCli(['--desktop', '--yes'], deps)).toBe(0)

    expect(fake.files.has(INSTALLER_ENTRY)).toBe(false)
    expect(fake.removed.filter((target) => target === INSTALLER_ENTRY)).toHaveLength(1)
  })
})
