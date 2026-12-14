import { describe, expect, it, vi } from 'vitest'
import { HostDesktopUiUnavailableError, makeNodeHostDesktopUi } from '../node-host-desktop-ui'

describe('the desktop calls of a Host outside the desktop shell (ADR 0084)', () => {
  it('prints a page it needs opened instead of opening a browser', async () => {
    const writeStandardError = vi.fn()
    const desktopUi = makeNodeHostDesktopUi({ writeStandardError })

    await desktopUi.openExternal('https://auth.example/sign-in?state=1')

    expect(writeStandardError).toHaveBeenCalledWith(
      'Open this link to continue: https://auth.example/sign-in?state=1\n',
    )
  })

  it('refuses what the client does and shows no notification', async () => {
    const desktopUi = makeNodeHostDesktopUi({ writeStandardError: vi.fn() })

    expect(() => desktopUi.showItemInFolder('/work/a.txt')).toThrow(HostDesktopUiUnavailableError)
    await expect(desktopUi.launchExternalApplication('code', ['/work'])).rejects.toThrow(
      HostDesktopUiUnavailableError,
    )
    expect(
      desktopUi.showNativeNotification({
        id: 'n',
        groupId: 'n',
        title: 't',
        body: 'b',
        silent: true,
      }),
    ).toBeNull()
  })
})
