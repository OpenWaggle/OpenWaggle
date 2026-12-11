import { describe, expect, it } from 'vitest'
import { AUTOMATION_BLOCKED } from '../../../ports/desktop-shell/__tests__/contracts/automation'
import { prepareElectronShell } from './contracts/electron-shell'

/*
 * Return to app, a link the pop-out cannot show and a second launch bring the main window forward
 * through `focusWindow`. Regression: a click in the macOS pop-out, a non-activating panel, leaves
 * another app active, and the main window then came forward only inside OpenWaggle, behind it.
 */
describe('bringing a window in front', () => {
  it.each([
    { platform: 'darwin', appFocusCalls: [{ steal: true }] },
    { platform: 'win32', appFocusCalls: [] },
    { platform: 'linux', appFocusCalls: [] },
  ] as const)(
    'on $platform restores, shows and focuses it, activating the app only on macOS',
    async ({ platform, appFocusCalls }) => {
      const { electron, windowPolicy } = await prepareElectronShell()
      const window = windowPolicy.createBrowserWindow({ show: false })
      window.minimize()

      windowPolicy.focusWindow(window, platform)

      expect(window.isMinimized()).toBe(false)
      expect(window.isVisible()).toBe(true)
      expect(electron.windows.getFocusedWindow()?.id).toBe(window.id)
      expect(electron.app.appFocusCalls).toEqual(appFocusCalls)
    },
  )

  it('under automation shows, focuses and activates nothing', async () => {
    const { electron, windowPolicy, enterAutomation } = await prepareElectronShell()
    const window = windowPolicy.createBrowserWindow({ show: false })
    enterAutomation()

    expect(() => windowPolicy.focusWindow(window, 'darwin')).toThrow(
      expect.objectContaining(AUTOMATION_BLOCKED),
    )
    expect(() => electron.module.app.focus({ steal: true })).toThrow(
      expect.objectContaining(AUTOMATION_BLOCKED),
    )
    expect(window.isVisible()).toBe(false)
    expect(electron.windows.getFocusedWindow()).toBeNull()
    expect(electron.app.appFocusCalls).toEqual([])
  })
})
