import { SessionId } from '@shared/types/brand'
import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useBackgroundRunStore } from '@/features/chat/state'
import { useSessionPopOutStore } from '@/features/session-pop-out/state'
import { useWorkspacePanelStore } from '../workspace-panel-store'

/*
 * The renderer half of the listener warning after many pop-outs: the Browser preview owners the
 * main window's page holds over pop-outs, with the real leases (`browser-preview-owner-leases.ts`).
 * The main process adds its listeners per owner it registers for this page.
 */
const registered = vi.hoisted(() => new Set<string>())

const api = vi.hoisted(() => ({
  onBrowserPreviewState: vi.fn(() => vi.fn()),
  onBrowserPreviewOpenRequest: vi.fn(() => vi.fn()),
  onBrowserPreviewOpenRequestCancellation: vi.fn(() => vi.fn()),
  registerBrowserPreviewOwner: vi.fn(async (ownerKey: string) => {
    registered.add(ownerKey)
  }),
  unregisterBrowserPreviewOwner: vi.fn(async (ownerKey: string) => {
    registered.delete(ownerKey)
  }),
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi(api),
}))

const { usePoppedOutSessionBrowserOwner } = await import('../usePoppedOutSessionBrowserOwner')
const { acquireBrowserPreviewOwner } = await import('../browser-preview-owner-leases')

const CYCLES = 15

async function popOutAndClose(sessionId: string) {
  act(() => useSessionPopOutStore.setState({ poppedOutSessionId: SessionId(sessionId) }))
  await waitFor(() => expect(registered.has(sessionId)).toBe(true))
  act(() => useSessionPopOutStore.setState({ poppedOutSessionId: null }))
}

describe('the main window over pop-outs', () => {
  beforeEach(() => {
    registered.clear()
    useWorkspacePanelStore.setState({ groups: {} })
    useBackgroundRunStore.setState({ activeRunIds: new Set() })
    useSessionPopOutStore.setState({ poppedOutSessionId: null, known: true })
  })

  it('keeps no owner for an idle Session once its pop-out closes, over 15 pop-outs', async () => {
    const shown = acquireBrowserPreviewOwner('main-session')
    await shown.ready
    renderHook(() => usePoppedOutSessionBrowserOwner())

    for (let index = 0; index < CYCLES; index += 1) {
      await popOutAndClose(`idle-${String(index)}`)
      await waitFor(() => expect([...registered]).toEqual(['main-session']))
    }
    shown.release()
    await waitFor(() => expect(registered.size).toBe(0))
  })

  it('keeps a Session whose Run is going until the Run ends, as for any Session it showed', async () => {
    renderHook(() => usePoppedOutSessionBrowserOwner())
    const sessions = Array.from({ length: CYCLES }, (_, index) => `running-${String(index)}`)
    act(() =>
      useBackgroundRunStore.setState({
        activeRunIds: new Set(sessions.map((sessionId) => SessionId(sessionId))),
      }),
    )

    for (const sessionId of sessions) await popOutAndClose(sessionId)
    expect(registered.size).toBe(CYCLES)

    act(() => useBackgroundRunStore.setState({ activeRunIds: new Set() }))
    await waitFor(() => expect(registered.size).toBe(0))
  })
})
