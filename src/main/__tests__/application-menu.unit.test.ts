import { describe, expect, it, vi } from 'vitest'
import type { ShellMenuItem } from '../ports/desktop-shell/menus'

const mocks = vi.hoisted(() => ({
  setApplicationMenu: vi.fn<(items: readonly ShellMenuItem[] | null) => void>(),
  restartSessionHostFromMenu: vi.fn(),
}))

vi.mock('../desktop-shell/desktop-menus', () => ({
  desktopMenus: { setApplicationMenu: mocks.setApplicationMenu },
}))
vi.mock('../desktop-shell/app-lifecycle', () => ({ appLifecycle: { isPackaged: () => true } }))
vi.mock('../session-host/gui-session-host-restart-entry', () => ({
  restartSessionHostFromMenu: mocks.restartSessionHostFromMenu,
}))

const { configureApplicationMenu, RESTART_SESSION_HOST_MENU_LABEL } =
  await import('../application-menu')

function installedMenu() {
  return mocks.setApplicationMenu.mock.calls.at(-1)?.[0] ?? null
}

describe('the application menu', () => {
  /* #707: the stale Session Host had no way out but a `kill` from a terminal. */
  it('has Restart Session Host… in a group of its own above Hide, on macOS', () => {
    configureApplicationMenu('OpenWaggle', true, 'darwin')
    const appMenu = installedMenu()?.[0]?.submenu ?? []
    const index = appMenu.findIndex((item) => item.label === RESTART_SESSION_HOST_MENU_LABEL)
    expect(RESTART_SESSION_HOST_MENU_LABEL).toBe('Restart Session Host…')
    expect(appMenu[index - 1]?.type).toBe('separator')
    expect(appMenu[index + 1]?.type).toBe('separator')
    expect(appMenu[index + 2]?.role).toBe('hide')

    appMenu[index]?.click?.()
    expect(mocks.restartSessionHostFromMenu).toHaveBeenCalledOnce()
  })

  it.each(['linux', 'win32'] satisfies NodeJS.Platform[])(
    'has no app menu in a packaged app on %s, so the restart is only in Settings',
    (platform) => {
      configureApplicationMenu('OpenWaggle', true, platform)
      expect(installedMenu()).toBeNull()
    },
  )
})
