import { SessionId } from '@shared/types/brand'
import { fromPartial } from '@total-typescript/shoehorn'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { useBackgroundRunStore } from '@/features/chat/state'
import { COLD_IMPORT_TIMEOUT_MS } from '@/test-utils/cold-import'
import { useWorkspacePanelStore } from '../workspace-panel-store'

const api = vi.hoisted(() => ({
  onBrowserPreviewState: vi.fn(() => vi.fn()),
  onBrowserPreviewOpenRequest: vi.fn(() => vi.fn()),
  onBrowserPreviewOpenRequestCancellation: vi.fn(() => vi.fn()),
  registerBrowserPreviewOwner: vi.fn(),
  unregisterBrowserPreviewOwner: vi.fn(),
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi(api),
}))

type Leases = typeof import('../browser-preview-owner-leases')
let leases: Leases

const HELD_KEY = 'openwaggle:browser-preview-held-owners'

function hold(...ownerKeys: string[]) {
  window.sessionStorage.setItem(HELD_KEY, JSON.stringify(ownerKeys))
}

function heldNow() {
  const stored: unknown = JSON.parse(window.sessionStorage.getItem(HELD_KEY) ?? '[]')
  return Array.isArray(stored) ? stored : []
}

async function settle() {
  await vi.advanceTimersByTimeAsync(0)
}

describe('browser preview owners across a main-window reload', () => {
  beforeAll(async () => {
    leases = await import('../browser-preview-owner-leases')
  }, COLD_IMPORT_TIMEOUT_MS)

  beforeEach(() => {
    vi.useFakeTimers()
    window.sessionStorage.clear()
    api.registerBrowserPreviewOwner.mockReset().mockResolvedValue(undefined)
    api.unregisterBrowserPreviewOwner.mockReset().mockResolvedValue(undefined)
    useWorkspacePanelStore.setState({ groups: {} })
  })

  afterEach(async () => {
    // Ends every Run and tab, so each owner this test took up is released and the next starts clean.
    useBackgroundRunStore.setState({ activeRunIds: new Set() })
    useWorkspacePanelStore.setState({ groups: {} })
    await settle()
    await vi.runAllTimersAsync()
    vi.useRealTimers()
  })

  it('takes up again a held Session that has a Run going, though the page never shows it', async () => {
    hold('run-session', 'idle-session')
    useBackgroundRunStore.getState().addActiveRun(SessionId('run-session'))

    leases.restoreBrowserPreviewOwnerLeases()
    await settle()

    expect(api.registerBrowserPreviewOwner).toHaveBeenCalledWith('run-session')
    expect(api.registerBrowserPreviewOwner).not.toHaveBeenCalledWith('idle-session')
  })

  it('releases it when its Run ends, as it does any owner', async () => {
    hold('run-session')
    useBackgroundRunStore.getState().addActiveRun(SessionId('run-session'))
    leases.restoreBrowserPreviewOwnerLeases()
    await settle()

    useBackgroundRunStore.getState().removeActiveRun(SessionId('run-session'))
    await settle()

    expect(api.unregisterBrowserPreviewOwner).toHaveBeenCalledWith('run-session')
    expect(heldNow()).toEqual([])
  })

  it('takes it up when the Run state arrives after the page has loaded', async () => {
    hold('late-session')
    leases.restoreBrowserPreviewOwnerLeases()
    await settle()
    expect(api.registerBrowserPreviewOwner).not.toHaveBeenCalled()

    // After the main process released it, a claim registers it again.
    await vi.advanceTimersByTimeAsync(40_000)
    useBackgroundRunStore.getState().addActiveRun(SessionId('late-session'))
    await settle()

    expect(api.registerBrowserPreviewOwner).toHaveBeenCalledWith('late-session')
  })

  it('takes up a held Session that keeps Browser tabs', async () => {
    hold('tab-session')
    useWorkspacePanelStore.setState({
      groups: { 'tab-session': fromPartial({ browserTabs: [fromPartial({ id: 'tab-1' })] }) },
    })

    leases.restoreBrowserPreviewOwnerLeases()
    await settle()

    expect(api.registerBrowserPreviewOwner).toHaveBeenCalledWith('tab-session')
  })

  it('never claims a Session with no Run and no tabs, and forgets it after the window', async () => {
    hold('idle-session')
    leases.restoreBrowserPreviewOwnerLeases()
    await vi.advanceTimersByTimeAsync(60_000)

    useBackgroundRunStore.getState().addActiveRun(SessionId('idle-session'))
    await settle()

    expect(api.registerBrowserPreviewOwner).not.toHaveBeenCalled()
    expect(heldNow()).toEqual([])
  })

  it('keeps what a page holds in sessionStorage while the lease lasts', async () => {
    const lease = leases.acquireBrowserPreviewOwner('shown-session')
    await vi.runAllTimersAsync()
    expect(heldNow()).toEqual(['shown-session'])

    lease.release()
    await vi.runAllTimersAsync()
    expect(heldNow()).toEqual([])
  })
})
