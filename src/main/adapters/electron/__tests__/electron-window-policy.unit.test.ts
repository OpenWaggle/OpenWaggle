import { fromPartial } from '@total-typescript/shoehorn'
import type { WebContents } from 'electron'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const electronMocks = vi.hoisted(() => {
  class BaseWindow {
    readonly options: { readonly show?: boolean }

    constructor(options: { readonly show?: boolean } = {}) {
      this.options = options
    }

    focus() {}
    isVisible() {
      return this.options.show ?? true
    }
    restore() {}
    show() {}
    showInactive() {}
  }

  class BrowserWindow extends BaseWindow {
    static getAllWindows() {
      return []
    }
  }
  class Menu {
    static buildFromTemplate() {
      return new Menu()
    }
    popup() {}
  }
  class Notification {
    static isSupported() {
      return true
    }
    show() {}
  }

  return {
    app: { focus: vi.fn(), on: vi.fn() },
    BaseWindow,
    BrowserWindow,
    Menu,
    Notification,
    dialog: {
      showCertificateTrustDialog: vi.fn(),
      showErrorBox: vi.fn(),
      showMessageBox: vi.fn(),
      showMessageBoxSync: vi.fn(),
      showOpenDialog: vi.fn(),
      showOpenDialogSync: vi.fn(),
      showSaveDialog: vi.fn(),
      showSaveDialogSync: vi.fn(),
    },
    shell: {
      beep: vi.fn(),
      openExternal: vi.fn(),
      openPath: vi.fn(),
      showItemInFolder: vi.fn(),
      trashItem: vi.fn(),
    },
  }
})

vi.mock('electron', () => electronMocks)
vi.mock('../../../env', () => ({
  env: { OPENWAGGLE_AUTOMATION: '1' },
  getSafeChildEnv: vi.fn(() => ({})),
}))

import {
  AutomationDesktopUiError,
  assertExternalApplicationLaunchAllowed,
  launchExternalApplication,
  openExternal,
  openPath,
  showErrorBox,
  showItemInFolder,
  showMessageBox,
  showNativeNotification,
} from '../../../desktop-ui'
import { osShell } from '../../../desktop-shell/os-shell'
import {
  createBaseWindow,
  createBrowserWindow,
  installAutomationDesktopUiBlockers,
  popupWebContentsMenu,
  revealBrowserWindowInactive,
} from '../electron-window-policy'

describe('automation desktop UI policy', () => {
  beforeEach(() => {
    electronMocks.dialog.showMessageBox = vi.fn()
    electronMocks.shell.openExternal = vi.fn()
  })

  it('fails closed for native dialogs and external application launches', async () => {
    installAutomationDesktopUiBlockers()

    await expect(openExternal('https://example.com')).rejects.toBeInstanceOf(
      AutomationDesktopUiError,
    )
    await expect(openPath('/tmp/openwaggle')).rejects.toBeInstanceOf(AutomationDesktopUiError)
    expect(() => showItemInFolder('/tmp/openwaggle')).toThrow(AutomationDesktopUiError)
    expect(() => showErrorBox('Shutdown failed', 'A terminal remains alive')).toThrow(
      AutomationDesktopUiError,
    )
    await expect(osShell.trashItem('/tmp/openwaggle')).rejects.toBeInstanceOf(
      AutomationDesktopUiError,
    )
    await expect(showMessageBox(null, { message: 'Continue?' })).rejects.toBeInstanceOf(
      AutomationDesktopUiError,
    )
    expect(() => assertExternalApplicationLaunchAllowed()).toThrow(AutomationDesktopUiError)
    expect(() => launchExternalApplication('code', ['/tmp/openwaggle'])).toThrow(
      AutomationDesktopUiError,
    )
    const guest = fromPartial<WebContents>({ focus: vi.fn() })
    expect(() => popupWebContentsMenu(createBrowserWindow({}), guest, [], null)).toThrow(
      AutomationDesktopUiError,
    )
    // Desktop notifications never reach the desktop from an automated run (ADR 0062).
    expect(
      showNativeNotification({ id: 'a', groupId: 'a', title: 'Title', body: 'Body', silent: true }),
    ).toBeNull()
    expect(() => new electronMocks.Notification().show()).toThrow(AutomationDesktopUiError)
  })

  it('mutes every web contents for good, so a hidden window makes no sound', () => {
    installAutomationDesktopUiBlockers()
    const [event, listener] = electronMocks.app.on.mock.lastCall ?? []
    expect(event).toBe('web-contents-created')

    const nativeSetAudioMuted = vi.fn()
    const contents = { setAudioMuted: nativeSetAudioMuted }
    listener?.({}, contents)
    contents.setAudioMuted(false)

    expect(nativeSetAudioMuted.mock.calls).toEqual([[true]])
  })

  it('forces every Electron window hidden and blocks direct reveal methods', () => {
    installAutomationDesktopUiBlockers()

    const window = createBrowserWindow({ show: true })
    const baseWindow = createBaseWindow({ show: true })

    expect(window.isVisible()).toBe(false)
    expect(() => window.show()).toThrow(AutomationDesktopUiError)
    expect(() => window.focus()).toThrow(AutomationDesktopUiError)
    expect(() => revealBrowserWindowInactive(window)).toThrow(AutomationDesktopUiError)
    expect(baseWindow.isVisible()).toBe(false)
    expect(() => baseWindow.show()).toThrow(AutomationDesktopUiError)
    expect(() => baseWindow.focus()).toThrow(AutomationDesktopUiError)
    expect(() => showItemInFolder('/tmp/image.png')).toThrow(AutomationDesktopUiError)
  })

  it('allows a test to install one explicit deterministic dialog response', async () => {
    installAutomationDesktopUiBlockers()
    electronMocks.dialog.showMessageBox = vi
      .fn()
      .mockResolvedValue({ checkboxChecked: false, response: 1 })

    await expect(showMessageBox(null, { message: 'Continue?' })).resolves.toMatchObject({
      response: 1,
    })
  })

  it('keeps hidden automation rendering at foreground rate without losing secure preferences', () => {
    const window = createBrowserWindow({
      webPreferences: { sandbox: true, contextIsolation: true, backgroundThrottling: true },
    })

    expect(window).toMatchObject({
      options: {
        show: false,
        webPreferences: { sandbox: true, contextIsolation: true, backgroundThrottling: false },
      },
    })
  })
})
