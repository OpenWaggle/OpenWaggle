import fs from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { dropIgnoredXdgBaseFolders } from '../xdg-base-folder'

describe('the XDG base folders the desktop app hands Electron (#712)', () => {
  it('drops an empty or relative one on Linux, where Chromium would use it as it is', () => {
    for (const value of ['', 'config', './config', '../config', '~/.config']) {
      const environment = {
        XDG_CONFIG_HOME: value,
        XDG_DATA_HOME: value,
        XDG_CACHE_HOME: value,
        HOME: '/home/ada',
      }
      dropIgnoredXdgBaseFolders(environment, 'linux')
      expect(environment, value).toEqual({ HOME: '/home/ada' })
    }
  })

  it('keeps an absolute one and leaves an unset one unset', () => {
    const environment = { XDG_CONFIG_HOME: '/srv/ada/config', XDG_DATA_HOME: '/srv/ada/data' }
    dropIgnoredXdgBaseFolders(environment, 'linux')
    expect(environment).toEqual({
      XDG_CONFIG_HOME: '/srv/ada/config',
      XDG_DATA_HOME: '/srv/ada/data',
    })
  })

  it('leaves macOS and Windows environments as they are', () => {
    for (const platform of ['darwin', 'win32'] as const) {
      const environment = { XDG_CONFIG_HOME: 'config', XDG_DATA_HOME: '', XDG_CACHE_HOME: 'cache' }
      dropIgnoredXdgBaseFolders(environment, platform)
      expect(environment, platform).toEqual({
        XDG_CONFIG_HOME: 'config',
        XDG_DATA_HOME: '',
        XDG_CACHE_HOME: 'cache',
      })
    }
  })

  // #712: the references said the desktop app used any XDG_CONFIG_HOME it was given.
  it('is the rule the data locations and environment variables references give', async () => {
    const reference = (page: string) =>
      fs.readFile(path.join(process.cwd(), 'website/src/content/docs/reference', page), 'utf8')
    const names = ['XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_CACHE_HOME', 'XDG_STATE_HOME']
    const environment: NodeJS.ProcessEnv = Object.fromEntries(names.map((name) => [name, 'x']))
    dropIgnoredXdgBaseFolders(environment, 'linux')
    const dropped = names.filter((name) => !(name in environment))

    expect(await reference('data-locations.md')).toContain(
      '| Linux | `$XDG_CONFIG_HOME/openwaggle/` when `XDG_CONFIG_HOME` is an absolute path, and `~/.config/openwaggle/` otherwise |',
    )
    expect(dropped).toEqual(['XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_CACHE_HOME'])
    expect(await reference('environment-variables.md')).toContain(
      'The desktop app does the same for `XDG_CONFIG_HOME`, `XDG_DATA_HOME` and `XDG_CACHE_HOME`.',
    )
  })
})
