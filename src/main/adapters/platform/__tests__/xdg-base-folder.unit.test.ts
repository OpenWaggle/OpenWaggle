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
})
