import * as Effect from 'effect/Effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// --- Shared mock handles ---
const mockCheckForUpdates = vi.fn()
const mockInstallUpdate = vi.fn()
const mockGetUpdateStatus = vi.fn()
const mockAppGetVersion = vi.fn((_arg?: string) => '0.1.0')
const mockListActiveRuns = vi.fn<() => unknown[]>(() => [])
const mockHostChannels: string[] = []
const mockShowMessageBoxOptions: { readonly message?: string }[] = []
const mockShowMessageBoxOwners: unknown[] = []
const senderWindows = new Map<unknown, DesktopWindow>()
const mockShowMessageBox = vi.fn(() => Promise.resolve({ response: 2 }))
const mockInterruptSessionRun = vi.fn((_sessionId: string) => Effect.void)
const handlers = new Map<string, (...args: unknown[]) => unknown>()

vi.mock('electron', () => ({
  app: { getVersion: () => mockAppGetVersion() },
  ipcMain: {
    handle: (channel: string, handler: (...args: unknown[]) => unknown) => {
      handlers.set(channel, handler)
    },
    on: vi.fn(),
  },
}))

vi.mock('../../runtime', () => ({
  runAppEffect: (effect: Effect.Effect<unknown, unknown>) => Effect.runPromise(effect),
  runAppEffectExit: (effect: Effect.Effect<unknown, unknown>) => Effect.runPromiseExit(effect),
}))
vi.mock('../../gui-runtime', () => ({
  runGuiEffect: (effect: Effect.Effect<unknown, unknown>) => Effect.runPromise(effect),
  runGuiEffectExit: (effect: Effect.Effect<unknown, unknown>) => Effect.runPromiseExit(effect),
}))

vi.mock('../../updater', () => ({
  checkForUpdates: (channel?: unknown) => mockCheckForUpdates(channel),
  installUpdate: () => mockInstallUpdate(),
}))

vi.mock('../../update-status', () => ({
  getUpdateStatus: () => mockGetUpdateStatus(),
  setUpdateWaitingForRuns: vi.fn(),
}))

vi.mock('../../application/gui-session-command-router', () => ({
  invokeConfiguredHostUi: (channel: string) => {
    mockHostChannels.push(channel)
    return Promise.resolve({ handled: true, result: mockListActiveRuns() })
  },
}))
vi.mock('../../application/host-ui-agent-operation', () => ({
  listHostUiActiveActivities: () => Effect.succeed([]),
}))
vi.mock('../../desktop-ui', () => ({
  browserWindowFromWebContents: (surface: unknown) => senderWindows.get(surface) ?? null,
  showMessageBox: (owner: unknown, options: { readonly message?: string }) => {
    mockShowMessageBoxOwners.push(owner)
    mockShowMessageBoxOptions.push(options)
    return mockShowMessageBox()
  },
}))
vi.mock('../../application/session-run-interruption-command', () => ({
  interruptSessionRunThrough: (_dispatch: unknown, sessionId: string) =>
    mockInterruptSessionRun(sessionId),
}))

vi.mock('../../logger', () => ({
  createLogger: () => ({
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  }),
}))

import { fakeDesktopWindow } from '../../__tests__/desktop-window.test-harness'
import { registerMainWindow } from '../../app-windows'
import type { DesktopWindow } from '../../ports/desktop-shell/desktop-windows'
import { registerUpdaterHandlers } from '../updater-handler'

describe('updater-handler', () => {
  beforeEach(() => {
    handlers.clear()
    mockCheckForUpdates.mockReset()
    mockInstallUpdate.mockReset()
    mockInstallUpdate.mockResolvedValue(undefined)
    mockGetUpdateStatus.mockReset()
    mockAppGetVersion.mockReset()
    mockAppGetVersion.mockReturnValue('0.1.0')
    mockGetUpdateStatus.mockReturnValue({ type: 'idle' })
  })

  describe('updater:check', () => {
    it('calls checkForUpdates when invoked', async () => {
      registerUpdaterHandlers()

      const handler = handlers.get('updater:check')
      expect(handler).toBeDefined()
      await handler?.({})
      expect(mockCheckForUpdates).toHaveBeenCalledWith(undefined)
    })

    it.each(['stable', 'beta', 'alpha'])('forwards the %s update channel', async (channel) => {
      registerUpdaterHandlers()

      const handler = handlers.get('updater:check')
      await handler?.({}, channel)
      expect(mockCheckForUpdates).toHaveBeenCalledWith(channel)
    })

    it.each(['https://attacker.example/update', 'latest', 'rc', null, { channel: 'stable' }])(
      'rejects invalid update channel %j before it reaches the updater',
      async (channel) => {
        registerUpdaterHandlers()

        const handler = handlers.get('updater:check')
        await expect(handler?.({}, channel)).rejects.toThrow('Invalid update channel')
        expect(mockCheckForUpdates).not.toHaveBeenCalled()
      },
    )
  })

  describe('updater:install', () => {
    beforeEach(() => {
      mockGetUpdateStatus.mockReturnValue({ type: 'downloaded', version: '1.0.0' })
      mockListActiveRuns.mockReset()
      mockListActiveRuns.mockReturnValue([])
      mockShowMessageBox.mockClear()
      mockInterruptSessionRun.mockClear()
      senderWindows.clear()
    })

    it('installs without asking when no agent run is active', async () => {
      registerUpdaterHandlers()

      const handler = handlers.get('updater:install')
      expect(handler).toBeDefined()
      await handler?.({})
      expect(mockShowMessageBox).not.toHaveBeenCalled()
      expect(mockInstallUpdate).toHaveBeenCalledOnce()
    })

    it('asks before restarting over active runs and installs nothing on Cancel', async () => {
      mockListActiveRuns.mockReturnValue([{ activity: 'agent-run', sessionId: 'session-1' }])
      registerUpdaterHandlers()

      await handlers.get('updater:install')?.({})

      expect(mockShowMessageBox).toHaveBeenCalledOnce()
      expect(mockInstallUpdate).not.toHaveBeenCalled()
    })

    it('counts a Session with both a run and a compaction once', async () => {
      mockListActiveRuns.mockReturnValue([
        { activity: 'agent-run', sessionId: 'session-1' },
        { activity: 'compaction', sessionId: 'session-1' },
      ])
      mockShowMessageBox.mockImplementationOnce(() => Promise.resolve({ response: 2 }))
      registerUpdaterHandlers()

      await handlers.get('updater:install')?.({})

      expect(mockShowMessageBox).toHaveBeenCalledOnce()
      expect(mockShowMessageBoxOptions.at(-1)?.message).toBe('1 agent run is still working.')
    })

    it('stops active runs before installing on Restart now', async () => {
      mockListActiveRuns
        .mockReturnValueOnce([{ activity: 'agent-run', sessionId: 'session-1' }])
        .mockReturnValueOnce([{ activity: 'agent-run', sessionId: 'session-1' }])
        .mockReturnValueOnce([{ activity: 'agent-run', sessionId: 'session-1' }])
        .mockReturnValue([])
      mockShowMessageBox.mockResolvedValueOnce({ response: 1 })
      registerUpdaterHandlers()

      await handlers.get('updater:install')?.({})

      expect(mockInterruptSessionRun).toHaveBeenCalledWith('session-1')
      expect(mockInstallUpdate).toHaveBeenCalledOnce()
    })

    // ADR 0079: quick actions keep working while an update waits for a Run, because this wait
    // only counts Runs. It sends the Host no stop, so the Host does not drain until the install.
    it('on Restart when idle only asks the Session Host for its active runs, every 3 s, until none is left', async () => {
      vi.useFakeTimers()
      try {
        const run = { activity: 'agent-run', sessionId: 'session-1' }
        mockListActiveRuns
          .mockReturnValueOnce([run])
          .mockReturnValueOnce([run])
          .mockReturnValueOnce([run])
          .mockReturnValue([])
        mockShowMessageBox.mockResolvedValueOnce({ response: 0 })
        mockHostChannels.length = 0
        registerUpdaterHandlers()

        await handlers.get('updater:install')?.({})
        await vi.advanceTimersByTimeAsync(0)
        expect(mockListActiveRuns).toHaveBeenCalledTimes(2)

        await vi.advanceTimersByTimeAsync(2_999)
        expect(mockListActiveRuns).toHaveBeenCalledTimes(2)
        await vi.advanceTimersByTimeAsync(1)
        expect(mockListActiveRuns).toHaveBeenCalledTimes(3)
        expect(mockInstallUpdate).not.toHaveBeenCalled()

        await vi.advanceTimersByTimeAsync(3_000)
        expect(mockListActiveRuns).toHaveBeenCalledTimes(4)
        expect(mockInstallUpdate).toHaveBeenCalledOnce()
        expect(mockInterruptSessionRun).not.toHaveBeenCalled()
        expect(new Set(mockHostChannels)).toEqual(new Set(['agent:list-active-runs']))
      } finally {
        vi.useRealTimers()
      }
    })

    // On the window that pressed it: a sheet on macOS, which does not hold the main process.
    // Before, the focused window or else the main window; and earlier still whichever window
    // Electron listed first, such as a Browser preview picture-in-picture viewer.
    it.each([
      { asker: 'a window', hasWindow: true },
      { asker: 'a page with no window', hasWindow: false },
    ])('asks on the window of $asker, not the main window', async ({ hasWindow }) => {
      const asking = fakeDesktopWindow()
      registerMainWindow(fakeDesktopWindow().window)
      const sender = asking.window.webContents
      if (hasWindow) senderWindows.set(sender, asking.window)
      mockListActiveRuns.mockReturnValue([{ activity: 'agent-run', sessionId: 'session-1' }])
      registerUpdaterHandlers()

      await handlers.get('updater:install')?.({ sender })

      expect(mockShowMessageBoxOwners.at(-1)).toBe(hasWindow ? asking.window : null)
    })
  })

  describe('updater:install-now', () => {
    it('stops active runs and installs without asking', async () => {
      mockGetUpdateStatus.mockReturnValue({ type: 'downloaded', version: '1.0.0' })
      const activeRun = { activity: 'agent-run', sessionId: 'session-1' }
      mockListActiveRuns
        .mockReturnValueOnce([activeRun])
        .mockReturnValueOnce([activeRun])
        .mockReturnValue([])
      mockShowMessageBox.mockClear()
      mockInterruptSessionRun.mockClear()
      registerUpdaterHandlers()

      await handlers.get('updater:install-now')?.({})

      expect(mockShowMessageBox).not.toHaveBeenCalled()
      expect(mockInterruptSessionRun).toHaveBeenCalledWith('session-1')
      expect(mockInstallUpdate).toHaveBeenCalledOnce()
    })
  })

  describe('updater:get-status', () => {
    it('returns the current update status', async () => {
      mockGetUpdateStatus.mockReturnValue({ type: 'checking' })
      registerUpdaterHandlers()

      const handler = handlers.get('updater:get-status')
      expect(handler).toBeDefined()
      const result = await handler?.({})
      expect(mockGetUpdateStatus).toHaveBeenCalledOnce()
      expect(result).toEqual({ type: 'checking' })
    })
  })

  describe('app:get-version', () => {
    it('returns the app version from electron', async () => {
      registerUpdaterHandlers()

      const handler = handlers.get('app:get-version')
      expect(handler).toBeDefined()
      const result = await handler?.({})
      expect(mockAppGetVersion).toHaveBeenCalledOnce()
      expect(result).toBe('0.1.0')
    })
  })
})
