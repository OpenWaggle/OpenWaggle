import { SessionId } from '@shared/types/brand'
import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { useBackgroundRunStore } from '@/features/chat/state'
import { useSessionPopOutStore } from '@/features/session-pop-out/state'
import { useUIStore } from '../ui-store'
import { useWorkspacePanelStore } from '../workspace-panel-store'

/*
 * The main window keeps a popped-out Session a Browser preview owner, so the agent's Browser
 * preview tool works for it, also when this window starts while the Session is popped out. The
 * real leases (`browser-preview-owner-leases.ts`) register the owner with the main process.
 */
const owners = vi.hoisted(() => {
  const refusal: { error: Error | null } = { error: null }
  return { registered: new Set<string>(), refusal }
})

const api = vi.hoisted(() => ({
  onBrowserPreviewState: vi.fn(() => vi.fn()),
  onBrowserPreviewOpenRequest: vi.fn(() => vi.fn()),
  onBrowserPreviewOpenRequestCancellation: vi.fn(() => vi.fn()),
  registerBrowserPreviewOwner: vi.fn(async (ownerKey: string) => {
    if (owners.refusal.error !== null) throw owners.refusal.error
    owners.registered.add(ownerKey)
  }),
  unregisterBrowserPreviewOwner: vi.fn(async (ownerKey: string) => {
    owners.registered.delete(ownerKey)
  }),
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi(api),
}))

const { usePoppedOutSessionBrowserOwner } = await import('../usePoppedOutSessionBrowserOwner')

function registered() {
  return [...owners.registered]
}

beforeEach(() => {
  owners.registered.clear()
  owners.refusal.error = null
  // No Session has a Run or Browser tabs, which would keep its owner.
  useWorkspacePanelStore.setState({ groups: {} })
  useBackgroundRunStore.setState({ activeRunIds: new Set() })
  useUIStore.setState({ toastMessage: null, toastData: null })
})

it('holds the popped-out Session from the start, and lets it go when it comes back', async () => {
  useSessionPopOutStore.setState({ poppedOutSessionId: SessionId('first'), known: true })
  const { unmount } = renderHook(() => usePoppedOutSessionBrowserOwner())
  await waitFor(() => expect(registered()).toEqual(['first']))

  act(() => useSessionPopOutStore.setState({ poppedOutSessionId: SessionId('second') }))
  await waitFor(() => expect(registered()).toEqual(['second']))

  act(() => useSessionPopOutStore.setState({ poppedOutSessionId: null }))
  await waitFor(() => expect(registered()).toEqual([]))

  unmount()
  expect(api.registerBrowserPreviewOwner.mock.calls.map(([ownerKey]) => ownerKey)).toEqual([
    'first',
    'second',
  ])
})

// A failed registration was an unhandled rejection, with no word to the user.
it('says so when the popped-out Session cannot be a Browser preview owner', async () => {
  owners.refusal.error = new Error('Too many Browser preview owners')
  useSessionPopOutStore.setState({ poppedOutSessionId: SessionId('first'), known: true })
  renderHook(() => usePoppedOutSessionBrowserOwner())

  await waitFor(() =>
    expect(useUIStore.getState().toastMessage).toBe(
      'Browser preview is unavailable for the popped-out session.',
    ),
  )
})
