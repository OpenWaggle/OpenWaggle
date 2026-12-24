import { EventEmitter } from 'node:events'
import { SessionId } from '@shared/types/brand'
import type { BrowserWindowConstructorOptions } from 'electron'
import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from 'vitest'

const created = vi.hoisted(() => {
  const windows: {
    readonly options: BrowserWindowConstructorOptions
    readonly calls: (readonly unknown[])[]
    readonly loadURL: ReturnType<typeof vi.fn>
    readonly events: { emit: (event: string) => boolean }
  }[] = []
  return { windows }
})
const policy: { readonly revealWindow: Mock<(window: unknown) => void> } = vi.hoisted(() => ({
  revealWindow: vi.fn<(window: unknown) => void>(),
}))

vi.mock('electron', () => ({ app: { isPackaged: true } }))
vi.mock('../../../desktop-automation-policy', () => ({ isAutomationMode: () => false }))
vi.mock('../../../error-reporting', () => ({ errorReportingRendererArguments: () => [] }))
vi.mock('../../../renderer-document-trust', () => ({ isTrustedRendererDocument: () => true }))
vi.mock('../../../renderer-protocol', () => ({
  devRendererUrl: () => null,
  INDEX_HTML: 'index.html',
  isTrustedRendererRequest: () => false,
  RENDERER_PROTOCOL_ORIGIN: 'openwaggle://app',
  rendererUrlWithAutomationIdentity: (url: string) => `${url}?openwaggle-automation-id=qa`,
}))
vi.mock('../../../security/web-security-policy', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../security/web-security-policy')>()),
  installCspHeaders: vi.fn(),
}))
vi.mock('../electron-window-policy', () => ({
  revealWindow: policy.revealWindow,
  createBrowserWindow: (options: BrowserWindowConstructorOptions) => {
    const calls: (readonly unknown[])[] = []
    const loadURL = vi.fn(async () => undefined)
    const events = new EventEmitter()
    created.windows.push({ options, calls, loadURL, events })
    const session = { setPermissionCheckHandler: vi.fn(), setPermissionRequestHandler: vi.fn() }
    return {
      on: (event: string, listener: () => void) => events.on(event, listener),
      once: (event: string, listener: () => void) => events.once(event, listener),
      loadURL,
      setAlwaysOnTop: (...args: unknown[]) => calls.push(['setAlwaysOnTop', ...args]),
      setVisibleOnAllWorkspaces: (...args: unknown[]) =>
        calls.push(['setVisibleOnAllWorkspaces', ...args]),
      webContents: { once: vi.fn(), on: vi.fn(), setWindowOpenHandler: vi.fn(), session },
    }
  },
}))

const REQUEST = {
  sessionId: SessionId('session 1'),
  branchId: 'branch-2',
  nodeId: 'node-3',
  appIconPath: '/icon.png',
  openLink: vi.fn(),
  bounds: { x: 1476, y: 276, width: 420, height: 600 },
  // The light Appearance's ground, so the window does not open on the dark one (ADR 0105).
  backgroundColor: '#ffffff',
}

const originalPlatform = process.platform

function onPlatform(platform: NodeJS.Platform) {
  Object.defineProperty(process, 'platform', { value: platform, configurable: true })
}

async function openPopOut(platform: NodeJS.Platform) {
  onPlatform(platform)
  const { createPopOutWindow } = await import('../electron-pop-out-window')
  createPopOutWindow(REQUEST)
  const window = created.windows.at(-1)
  if (!window) throw new Error('No window was created.')
  return window
}

describe('createPopOutWindow', () => {
  beforeEach(() => {
    created.windows.length = 0
    policy.revealWindow.mockReset()
  })
  afterEach(() => {
    onPlatform(originalPlatform)
  })

  it('opens on the background of the Appearance it is given', async () => {
    const window = await openPopOut('darwin')

    expect(window.options.backgroundColor).toBe('#ffffff')
  })

  it('opens the Session at its branch and node, marked as a pop-out for the startup frame', async () => {
    const window = await openPopOut('darwin')

    expect(window.loadURL).toHaveBeenCalledExactlyOnceWith(
      'openwaggle://app/index.html?openwaggle-automation-id=qa&window=pop-out#/sessions/session%201?branch=branch-2&node=node-3',
    )
    expect(window.options).toMatchObject({
      x: 1476,
      y: 276,
      width: 420,
      height: 600,
      minWidth: 420,
      minHeight: 400,
      show: false,
      fullscreenable: false,
      alwaysOnTop: true,
      webPreferences: expect.objectContaining({
        sandbox: true,
        contextIsolation: true,
        backgroundThrottling: false,
        additionalArguments: expect.arrayContaining([
          '--openwaggle-window-role=pop-out:session%201',
        ]),
      }),
    })
  })

  it.each([
    {
      platform: 'darwin',
      type: 'panel',
      calls: [
        ['setAlwaysOnTop', true, 'floating'],
        [
          'setVisibleOnAllWorkspaces',
          true,
          { visibleOnFullScreen: true, skipTransformProcessType: true },
        ],
      ],
    },
    { platform: 'win32', type: undefined, calls: [['setAlwaysOnTop', true, 'normal']] },
    {
      platform: 'linux',
      type: undefined,
      calls: [
        ['setAlwaysOnTop', true, 'normal'],
        ['setVisibleOnAllWorkspaces', true, {}],
      ],
    },
  ] as const)('stays on top the way $platform allows', async ({ platform, type, calls }) => {
    const window = await openPopOut(platform)

    expect(window.options.type).toBe(type)
    expect(window.calls).toEqual(calls)
  })

  // A reload must not bring a window that floats over other apps forward again.
  it('shows the pop-out once, when its first page is ready, and not on a reload', async () => {
    const window = await openPopOut('darwin')

    window.events.emit('ready-to-show')
    window.events.emit('ready-to-show')

    expect(policy.revealWindow).toHaveBeenCalledOnce()
  })
})
