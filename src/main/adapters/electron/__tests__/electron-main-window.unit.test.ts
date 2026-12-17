import { beforeEach, describe, expect, it, vi } from 'vitest'

const windowOptions = vi.hoisted(() => {
  const captured: unknown[] = []
  const readyToShow: (() => void)[] = []
  return { captured, readyToShow, automation: true, revealWindow: vi.fn(), focusWindow: vi.fn() }
})

vi.mock('../../platform/platform-info', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../platform/platform-info')>()),
  homeDirectory: () => '/Users/fixture',
}))
vi.mock('electron', () => ({ app: { isPackaged: true } }))
vi.mock('../../../desktop-automation-policy', () => ({
  isAutomationMode: () => windowOptions.automation,
}))
vi.mock('../../../error-reporting', () => ({ errorReportingRendererArguments: () => [] }))
vi.mock('../../../renderer-document-trust', () => ({ isTrustedRendererDocument: () => true }))
vi.mock('../../../renderer-protocol', () => ({
  devRendererUrl: () => null,
  INDEX_HTML: 'index.html',
  isTrustedRendererRequest: () => false,
  RENDERER_PROTOCOL_ORIGIN: 'openwaggle://app',
  rendererUrlWithAutomationIdentity: (url: string) => url,
}))
vi.mock('../../../security/web-security-policy', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../security/web-security-policy')>()),
  installCspHeaders: vi.fn(),
}))
vi.mock('../electron-window-policy', () => ({
  revealWindow: windowOptions.revealWindow,
  focusWindow: windowOptions.focusWindow,
  createBrowserWindow: (options: unknown) => {
    windowOptions.captured.push(options)
    const session = { setPermissionCheckHandler: vi.fn(), setPermissionRequestHandler: vi.fn() }
    return {
      on: (event: string, listener: () => void) => {
        if (event === 'ready-to-show') windowOptions.readyToShow.push(listener)
      },
      loadURL: vi.fn(async () => undefined),
      webContents: { once: vi.fn(), on: vi.fn(), setWindowOpenHandler: vi.fn(), session },
    }
  },
}))

describe('createMainWindow', () => {
  beforeEach(() => {
    windowOptions.captured.length = 0
    windowOptions.readyToShow.length = 0
    windowOptions.automation = true
    windowOptions.revealWindow.mockReset()
    windowOptions.focusWindow.mockReset()
  })

  it("passes main's home directory to the preload as a renderer argument", async () => {
    const { createMainWindow } = await import('../electron-main-window')
    createMainWindow({ appIconPath: '/icon.png', startupMark: () => undefined, openLink: vi.fn() })

    expect(windowOptions.captured).toEqual([
      expect.objectContaining({
        webPreferences: expect.objectContaining({
          additionalArguments: expect.arrayContaining([
            '--openwaggle-home-directory=/Users/fixture',
          ]),
          sandbox: true,
          contextIsolation: true,
        }),
      }),
    ])
  })

  // Return to app reopening a closed main window: it comes in front of the app the user is in.
  it.each([
    { comesForward: undefined, automation: false, reveals: 1, focuses: 0 },
    { comesForward: true, automation: false, reveals: 0, focuses: 1 },
    { comesForward: true, automation: true, reveals: 0, focuses: 0 },
  ])(
    'once ready, comesForward $comesForward under automation $automation',
    async ({ comesForward, automation, reveals, focuses }) => {
      windowOptions.automation = automation
      const { createMainWindow } = await import('../electron-main-window')
      createMainWindow({
        appIconPath: '/icon.png',
        startupMark: () => undefined,
        openLink: vi.fn(),
        ...(comesForward === undefined ? {} : { comesForward }),
      })

      for (const ready of windowOptions.readyToShow) ready()

      expect(windowOptions.revealWindow).toHaveBeenCalledTimes(reveals)
      expect(windowOptions.focusWindow).toHaveBeenCalledTimes(focuses)
    },
  )

  it('comes forward on its first showing only', async () => {
    windowOptions.automation = false
    const { createMainWindow } = await import('../electron-main-window')
    createMainWindow({
      appIconPath: '/icon.png',
      startupMark: () => undefined,
      openLink: vi.fn(),
      comesForward: true,
    })

    for (const ready of windowOptions.readyToShow) ready()
    for (const ready of windowOptions.readyToShow) ready()

    expect(windowOptions.focusWindow).toHaveBeenCalledOnce()
    expect(windowOptions.revealWindow).toHaveBeenCalledOnce()
  })
})
