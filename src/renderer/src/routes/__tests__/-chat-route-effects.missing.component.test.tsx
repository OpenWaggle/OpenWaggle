import { SessionId } from '@shared/types/brand'
import { renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useChatStore } from '@/features/chat/state'
import { useSessionStore } from '@/features/sessions/state'
import { useChatRouteEffects } from '../-chat-route-effects'
import { testRouterStatus as router } from './-chat-route-router-status'

const navigate = vi.hoisted(() => vi.fn())
vi.mock('@tanstack/react-router', async () => ({
  useNavigate: () => navigate,
  useRouterState: (await import('./-chat-route-router-status')).useTestRouterState,
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    updateSessionTreeUiState: vi.fn().mockResolvedValue(undefined),
    getGitStatus: vi.fn(() => new Promise(() => {})),
    listGitBranches: vi.fn(() => new Promise(() => {})),
  }),
}))

const GONE = SessionId('gone-session')
const props = { branchId: null, diffOpen: false, nodeId: null, sessionId: String(GONE) }

describe('the chat route when its Session is gone', () => {
  beforeEach(() => {
    navigate.mockReset()
    router.set('idle')
    useChatStore.setState({
      activeSessionId: GONE,
      activeSession: null,
      draftSession: null,
      missingSessionIds: new Set([GONE]),
      sessionById: new Map(),
      setActiveSession: vi.fn(),
    })
    useSessionStore.setState({ draftBranch: null, clearDraftBranchForSession: vi.fn() })
  })

  it('sends the main window home', async () => {
    renderHook(() => useChatRouteEffects(props))

    await waitFor(() => expect(navigate).toHaveBeenCalledWith({ to: '/', replace: true }))
  })

  // Deleting the popped-out Session closes its pop-out, and the main window keeps showing what it
  // showed.
  it('asks its window to close instead when the window is a Session pop-out', async () => {
    const onRouteSessionMissing = vi.fn<() => void>()

    renderHook(() => useChatRouteEffects({ ...props, onRouteSessionMissing }))

    await waitFor(() => expect(onRouteSessionMissing).toHaveBeenCalledOnce())
    expect(navigate).not.toHaveBeenCalled()
  })
})
