import fs from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { resolveXdgFolders } from '../../src/main/adapters/server-cli/server-system'
import { linuxInstallPaths } from '../../src/main/adapters/server-cli/linux-install-paths'
import { runInstallerBlock } from '../test-support/installer-blocks'

const HOME = '/home/ada'
const XDG_CONFIG_HOME_VALUES = ['/srv/ada/config', '', 'config', './config', '~/.config'] as const

/** Where `openwaggle setup` writes the systemd user unit for this XDG_CONFIG_HOME. */
function setupUnitPath(xdgConfigHome: string) {
  const folders = resolveXdgFolders({ XDG_CONFIG_HOME: xdgConfigHome }, HOME, path.posix.join)
  return linuxInstallPaths({ homeDir: HOME, ...folders, join: path.posix.join }).systemdUnitPath
}

async function installerOutput(command: string, xdgConfigHome: string) {
  const result = await runInstallerBlock(
    ['XDG CONFIG HOME', 'UPDATE CHANNEL PREFERENCE'],
    `HOME="$1" XDG_CONFIG_HOME="$2" ${command}`,
    [HOME, xdgConfigHome],
  )
  expect(result.stderr).toBe('')
  return result.stdout.trim()
}

describe('the quick installer XDG config folder', () => {
  it('looks for the systemd unit where openwaggle setup writes it', async () => {
    for (const value of XDG_CONFIG_HOME_VALUES) {
      expect(await installerOutput('host_systemd_unit_path', value), value).toBe(
        setupUnitPath(value),
      )
    }
    expect(await installerOutput('host_systemd_unit_path', 'config')).toBe(
      '/home/ada/.config/systemd/user/openwaggle-host.service',
    )
  })

  it('finds the systemd unit through that helper after a desktop install', async () => {
    const source = await fs.readFile('scripts/install.sh', 'utf8')
    expect(source).toContain('SYSTEMD_UNIT_PATH="$(host_systemd_unit_path)"')
  })

  it('saves the update channel in ~/.config unless XDG_CONFIG_HOME is an absolute path', async () => {
    const intent = 'PLATFORM=linux; update_channel_intent_path'
    expect(await installerOutput(intent, '/srv/ada/config')).toBe(
      '/srv/ada/config/openwaggle/install-update-channel',
    )
    for (const value of ['', 'config', './config']) {
      expect(await installerOutput(intent, value), value).toBe(
        '/home/ada/.config/openwaggle/install-update-channel',
      )
    }
  })

  it('reads XDG_CONFIG_HOME only in xdg_config_home', async () => {
    const source = await fs.readFile('scripts/install.sh', 'utf8')
    const readers = source.split('\n').filter((line) => line.includes('XDG_CONFIG_HOME'))
    expect(readers).toEqual([
      '# XDG_CONFIG_HOME when it is an absolute path, else ~/.config. An empty or relative value counts',
      '  case "${XDG_CONFIG_HOME:-}" in',
      `    /*) printf '%s\\n' "\${XDG_CONFIG_HOME}" ;;`,
    ])
  })
})
