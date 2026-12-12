import { SessionId } from '@shared/types/brand'
import { fromPartial } from '@total-typescript/shoehorn'
import { Context, Effect } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { registerPopOutWindow } from '../app-windows'
import type * as Admission from '../desktop-native-admission'
import { startAppGuiDesktopServices } from '../gui-desktop-services'
import { BrowserPreviewAutomationService } from '../ports/browser-preview-automation-service'
import {
  DesktopNativeQuarantinedError,
  DesktopServiceAttachmentError,
} from '../session-host/gui-desktop-service-lifecycle'
import type { LocalSessionHostPaths } from '../session-host/local-session-paths'
import { fakeDesktopWindow } from './desktop-window.test-harness'

const mocks = vi.hoisted(() => {
  const events: string[] = []
  return {
    events,
    startBridge: vi.fn(),
    makeExecutor: vi.fn((..._args: unknown[]) => ({})),
    stop: vi.fn(),
    markClosed: vi.fn(),
    closeTerminals: vi.fn(),
    closeBrowsers: vi.fn(),
    disposeRuntime: vi.fn(),
    beginShutdown: vi.fn(),
    quarantine: vi.fn((..._args: unknown[]) => {}),
    attachment: vi.fn<() => 'attached' | 'reconnecting' | 'stopped'>(() => 'attached'),
    registeredOwners: new Set<string>(),
  }
})
vi.mock('../adapters/electron/browser-preview/browser-preview', () => ({
  browserPreviewManager: {
    closeForOwner: vi.fn(),
    acquireMutationFence: vi.fn(),
    listOwnedPreviews: () => [],
    beginShutdown: () => mocks.beginShutdown(),
    closeAll: () => mocks.closeBrowsers(),
  },
}))
vi.mock('../adapters/electron/browser-preview/browser-preview-owner-registry', () => ({
  browserPreviewOwnerRegistry: {
    isRegistered: (ownerKey: string) => mocks.registeredOwners.has(ownerKey),
  },
}))
vi.mock('../desktop-native-admission', async () => ({
  DesktopNativeRecoveryUnavailableError: (
    await vi.importActual<typeof Admission>('../desktop-native-admission')
  ).DesktopNativeRecoveryUnavailableError,
  quarantineDesktopNativeAdmission: (...args: unknown[]) => mocks.quarantine(...args),
}))
// The Session Host closes terminals on a clean quit (ADR 0079); the window asks it to.
vi.mock('../ipc/terminal-handler', () => ({
  cleanupTerminals: () => mocks.closeTerminals(),
}))
vi.mock('../session-host/gui-desktop-service-executor', () => ({
  makeGuiDesktopServiceExecutor: (...args: unknown[]) => mocks.makeExecutor(...args),
}))
vi.mock('../session-host/gui-desktop-service-bridge', async () => ({
  ...(await import('../session-host/gui-desktop-service-lifecycle')),
  startGuiDesktopServiceBridge: (...args: unknown[]) => mocks.startBridge(...args),
}))

function input() {
  const context = Context.make(BrowserPreviewAutomationService, fromPartial({}))
  return {
    client: { paths: fromPartial<LocalSessionHostPaths>({}), clientVersion: 'test' },
    runEffect: <A, E>(effect: Effect.Effect<A, E, BrowserPreviewAutomationService>) =>
      Effect.runPromise(Effect.provide(effect, context)),
    disposeRuntime: () => mocks.disposeRuntime(),
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.events.splice(0)
  mocks.stop.mockImplementation(async () => {
    mocks.events.push('stop')
  })
  mocks.markClosed.mockImplementation(async () => {
    mocks.events.push('receipt')
  })
  mocks.closeTerminals.mockImplementation(async () => {
    mocks.events.push('terminals')
  })
  mocks.closeBrowsers.mockImplementation(async () => {
    mocks.events.push('browsers')
  })
  mocks.disposeRuntime.mockImplementation(async () => {
    mocks.events.push('runtime')
  })
  mocks.beginShutdown.mockImplementation(() => {
    mocks.events.push('admission-closed')
  })
  mocks.attachment.mockReturnValue('attached')
  mocks.startBridge.mockResolvedValue({
    stop: mocks.stop,
    markClosed: mocks.markClosed,
    attachment: mocks.attachment,
  })
})

describe('desktop startup ownership wiring', () => {
  it('returns ordered cleanup only after a successful attachment', async () => {
    const cleanup = await startAppGuiDesktopServices(input())
    expect(mocks.events).toEqual([])
    await cleanup()
    await cleanup()
    expect(mocks.events).toEqual([
      'stop',
      'admission-closed',
      'terminals',
      'runtime',
      'browsers',
      'receipt',
    ])
    expect(mocks.quarantine).not.toHaveBeenCalled()
  })

  it('cleans the exact acquired lifecycle before surfacing an initial attachment failure', async () => {
    const error = new DesktopServiceAttachmentError(
      { stop: mocks.stop, markClosed: mocks.markClosed, attachment: mocks.attachment },
      new Error('initial ready failed'),
    )
    mocks.startBridge.mockRejectedValue(error)
    await expect(startAppGuiDesktopServices(input())).rejects.toBe(error)
    expect(mocks.events).toEqual([
      'stop',
      'admission-closed',
      'terminals',
      'runtime',
      'browsers',
      'receipt',
    ])
    expect(mocks.quarantine).not.toHaveBeenCalled()
  })

  it('keeps a quarantined GUI available without forging another desktop cleanup receipt', async () => {
    mocks.startBridge.mockRejectedValue(new DesktopNativeQuarantinedError())
    const cleanup = await startAppGuiDesktopServices(input())
    expect(mocks.quarantine).toHaveBeenCalledOnce()
    expect(mocks.events).toEqual([])
    await cleanup()
    expect(mocks.events).toEqual(['admission-closed', 'terminals', 'runtime', 'browsers'])
    expect(mocks.markClosed).not.toHaveBeenCalled()
    expect(mocks.stop).not.toHaveBeenCalled()
  })

  it('does not publish clean ownership when initial failure cleanup cannot close native resources', async () => {
    const error = new DesktopServiceAttachmentError(
      { stop: mocks.stop, markClosed: mocks.markClosed, attachment: mocks.attachment },
      new Error('initial ready failed'),
    )
    mocks.startBridge.mockRejectedValue(error)
    mocks.closeTerminals.mockRejectedValue(new Error('native process remains alive'))
    await expect(startAppGuiDesktopServices(input())).rejects.toThrow(
      'native process remains alive',
    )
    expect(mocks.markClosed).not.toHaveBeenCalled()
    expect(mocks.disposeRuntime).not.toHaveBeenCalled()
    expect(mocks.closeBrowsers).not.toHaveBeenCalled()
  })
})

// A popped-out Session is open in the app, so Hive cleanup keeps the Worker it shows even while no
// window registers it, as when the main window has closed.
describe('the Browser preview owners the Host asks about', () => {
  async function inspect(ownerKey: string) {
    await startAppGuiDesktopServices(input())
    const services: unknown = mocks.makeExecutor.mock.calls[0]?.[0]
    const inspectOwner: unknown = Reflect.get(Object(services), 'inspectBrowserOwner')
    if (typeof inspectOwner !== 'function') throw new Error('No inspectBrowserOwner')
    return inspectOwner(ownerKey)
  }

  it('counts the popped-out Session as open, and no other unregistered one', async () => {
    mocks.registeredOwners.clear()
    mocks.registeredOwners.add('registered')
    const popOut = fakeDesktopWindow()
    registerPopOutWindow(popOut.window, SessionId('popped-out'))

    expect(await inspect('popped-out')).toEqual({ registered: true, previews: 0 })
    expect(await inspect('registered')).toEqual({ registered: true, previews: 0 })
    expect(await inspect('closed')).toEqual({ registered: false, previews: 0 })
    // Its page is destroyed as it closes, and the registry forgets it.
    popOut.close()
    expect(await inspect('popped-out')).toEqual({ registered: false, previews: 0 })
  })
})
