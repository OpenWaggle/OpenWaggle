import { SessionId } from '@shared/types/brand'
import { act, renderHook } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { useSessionPopOutStore } from '@/features/session-pop-out/state'
import { useUIStore } from '../ui-store'

/*
 * The main window keeps a popped-out Session a Browser preview owner, so the agent's Browser
 * preview tool works for it, also when this window starts while the Session is popped out.
 */
const leases = vi.hoisted(() => {
  const acquired: string[] = []
  const released: string[] = []
  const registration: { ready: () => Promise<void> } = { ready: async () => undefined }
  return { acquired, released, registration }
})

vi.mock('../browser-preview-owner-leases', () => ({
  acquireBrowserPreviewOwner: (ownerKey: string) => {
    leases.acquired.push(ownerKey)
    return { ready: leases.registration.ready(), release: () => leases.released.push(ownerKey) }
  },
}))

const { usePoppedOutSessionBrowserOwner } = await import('../usePoppedOutSessionBrowserOwner')

beforeEach(() => {
  leases.acquired.length = 0
  leases.released.length = 0
  leases.registration.ready = async () => undefined
  useUIStore.setState({ toastMessage: null, toastData: null })
})

it('holds the popped-out Session from the start, and lets it go when it comes back', () => {
  useSessionPopOutStore.setState({ poppedOutSessionId: SessionId('first'), known: true })
  const { unmount } = renderHook(() => usePoppedOutSessionBrowserOwner())
  expect(leases.acquired).toEqual(['first'])

  act(() => useSessionPopOutStore.setState({ poppedOutSessionId: SessionId('second') }))
  expect(leases).toMatchObject({ acquired: ['first', 'second'], released: ['first'] })

  act(() => useSessionPopOutStore.setState({ poppedOutSessionId: null }))
  expect(leases.released).toEqual(['first', 'second'])

  unmount()
  expect(leases.acquired).toEqual(['first', 'second'])
})

// A failed registration was an unhandled rejection, with no word to the user.
it('says so when the popped-out Session cannot be a Browser preview owner', async () => {
  leases.registration.ready = async () => {
    throw new Error('Too many Browser preview owners')
  }
  useSessionPopOutStore.setState({ poppedOutSessionId: SessionId('first'), known: true })
  renderHook(() => usePoppedOutSessionBrowserOwner())

  await vi.waitFor(() =>
    expect(useUIStore.getState().toastMessage).toBe(
      'Browser preview is unavailable for the popped-out session.',
    ),
  )
})
