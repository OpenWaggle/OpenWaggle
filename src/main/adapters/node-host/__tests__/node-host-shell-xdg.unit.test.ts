import { describe, expect, it } from 'vitest'
import { nodeHostXdgFolders } from '../node-host-shell'

describe('the Node Host shell XDG folders (ADR 0090)', () => {
  it('passes an absolute XDG_CONFIG_HOME and XDG_DATA_HOME on', () => {
    expect(
      nodeHostXdgFolders({ XDG_CONFIG_HOME: '/srv/ada/config', XDG_DATA_HOME: '/srv/ada/data' }),
    ).toEqual({
      config: { xdgConfigHome: '/srv/ada/config' },
      data: { xdgDataHome: '/srv/ada/data' },
    })
  })

  it('treats an unset, empty or relative one as unset, as the server CLI does', () => {
    for (const value of [undefined, '', 'config', './config', '~/.config']) {
      expect(nodeHostXdgFolders({ XDG_CONFIG_HOME: value, XDG_DATA_HOME: value }), value).toEqual({
        config: {},
        data: {},
      })
    }
  })
})
