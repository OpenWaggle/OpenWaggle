import { SessionId } from '@shared/types/brand'
import type { WindowRole } from '@shared/window-role-argument'
import { act, screen } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { handOffNewSession, handOffSession, useChatStore } from '@/features/chat/state'
import { setWindowSize } from '@/test-utils/fake-panel-layout'
import { OTHER, POPPED_OUT, popOutBridge, renderPopOutRoot } from './pop-out-root.test-harness'

/*
 * A pop-out shows one Session. "Fork from here" and other call sites select a Session in the chat
 * store before they navigate; the pop-out refuses the selection, its route guard cancels the
 * navigation, and the main window is asked to open the other Session.
 */
const bridge = vi.hoisted(() => ({ api: {} }))

vi.mock('@/shared/lib/window-role', () => {
  const role: WindowRole = { kind: 'pop-out', sessionId: SessionId('popped-out') }
  return {
    windowRole: () => role,
    popOutSessionId: () => role.sessionId,
    isPopOutWindow: () => true,
  }
})
vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApiOf(bridge),
}))

let ipc: ReturnType<typeof popOutBridge>

beforeEach(() => {
  ipc = popOutBridge()
  bridge.api = ipc.api
  setWindowSize(420, 600)
})

it('stays on its own Session when another is selected and navigated to, and sends that one to the main window', async () => {
  const view = await renderPopOutRoot()
  ipc.members.getSessionDetail.mockClear()

  await act(async () => {
    useChatStore.getState().setActiveSession(OTHER)
    await view.router.navigate({ to: '/sessions/$sessionId', params: { sessionId: OTHER } })
  })

  expect(useChatStore.getState().activeSessionId).toBe(POPPED_OUT)
  expect(view.router.state.location.pathname).toBe(`/sessions/${POPPED_OUT}`)
  expect(ipc.members.getSessionDetail).not.toHaveBeenCalledWith(OTHER)
  expect(screen.getByText('Change the files')).toBeTruthy()
  expect(ipc.members.openInMainWindow).toHaveBeenCalledExactlyOnceWith({
    kind: 'open-session',
    sessionId: OTHER,
    search: '',
  })
})

it('opens a fork in the main window with its drafted text, and a new session there too', async () => {
  await renderPopOutRoot()

  expect(handOffSession(OTHER, 'Try it another way')).toBe(true)
  expect(handOffNewSession('/repo/other')).toBe(true)

  expect(ipc.members.openInMainWindow.mock.calls).toEqual([
    [{ kind: 'open-session', sessionId: OTHER, search: '', draftText: 'Try it another way' }],
    [{ kind: 'new-session', projectPath: '/repo/other' }],
  ])
  expect(useChatStore.getState().draftSession).toBeNull()
  expect(useChatStore.getState().activeSessionId).toBe(POPPED_OUT)
})
