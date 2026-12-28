import { SessionId, SupportedModelId } from '@shared/types/brand'
import { QueryClient } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useChatStore } from '@/features/chat/state'
import { useSessionRemovalStore } from '@/features/sessions/state'
import { createSidebarSessionActions } from '../sidebar-session-actions'

const mocks = vi.hoisted(() => ({
  archiveSession: vi.fn(),
  listSessionsByIds: vi.fn(async () => []),
  archiveWorkspaceOwner: vi.fn(),
  deleteWorkspaceOwner: vi.fn(),
}))
vi.mock('@/shared/lib/ipc', () => ({ api: mocks }))
vi.mock('@/shell/workspace-panel-cleanup', () => ({
  archiveWorkspaceOwner: mocks.archiveWorkspaceOwner,
  deleteWorkspaceOwner: mocks.deleteWorkspaceOwner,
}))

beforeEach(() => {
  mocks.archiveSession.mockReset().mockResolvedValue(undefined)
  mocks.archiveWorkspaceOwner.mockReset().mockResolvedValue(undefined)
  mocks.deleteWorkspaceOwner.mockReset().mockResolvedValue(undefined)
  useChatStore.setState({ sessions: [], sessionById: new Map() })
})

const [A, B, C] = [SessionId('a'), SessionId('b'), SessionId('c')]

/**
 * The chat store still names B, the Session the reader left, until it is left or cleared; `place.onSidebarPage` says where they
 * are, and may change while the removal runs.
 */
function actionsWith(place: { onSidebarPage: boolean }) {
  const navigate = vi.fn()
  let active: SessionId | null = B
  const selectSession = vi.fn((id: SessionId) => {
    active = id
  })
  const clearActiveSession = vi.fn(() => {
    active = null
  })
  const showActionToast = vi.fn()
  const actions = createSidebarSessionActions({
    activeSessionId: B,
    removalNavigation: {
      getActiveSessionId: () => active,
      getVisibleSessionIds: () => [A, B, C],
      isSessionListed: () => true,
      selectSession,
      clearActiveSession,
      isOnSidebarPage: () => place.onSidebarPage,
    },
    matchingActiveSessionTree: null,
    matchingActiveWorkspace: null,
    navigate,
    projectPath: '/project',
    queryClient: new QueryClient(),
    selectedModel: SupportedModelId('openai/gpt-5'),
    showToast: vi.fn(),
    showPersistentToast: vi.fn(),
    showActionToast,
    clearTransientDraftContext: vi.fn(),
    deleteSession: async () => ({ keptChatFolders: [] }),
    loadChatSessions: async () => {},
    loadSessionTrees: async () => {},
    refreshSessionWorkspace: async () => {},
    togglePin: vi.fn(),
  })
  const reopen = () => {
    active = B
  }
  return { actions, navigate, selectSession, clearActiveSession, showActionToast, reopen }
}

describe('removing the Session the reader left for a Sidebar page (ADR 0093)', () => {
  it('archives it and stays on the page, forgetting the Session', async () => {
    const { actions, navigate, selectSession, clearActiveSession } = actionsWith({
      onSidebarPage: true,
    })

    actions.archive(B)

    await vi.waitFor(() => expect(clearActiveSession).toHaveBeenCalledOnce())
    expect(selectSession).not.toHaveBeenCalled()
    expect(navigate).not.toHaveBeenCalled()
  })

  it('deletes it and stays on the page', async () => {
    const { actions, navigate, selectSession, clearActiveSession } = actionsWith({
      onSidebarPage: true,
    })

    actions.delete(B)

    await vi.waitFor(() => expect(clearActiveSession).toHaveBeenCalledOnce())
    expect(selectSession).not.toHaveBeenCalled()
    expect(navigate).not.toHaveBeenCalled()
  })

  it('still opens the neighbour when the reader is viewing the Session', async () => {
    const { actions, selectSession, clearActiveSession } = actionsWith({ onSidebarPage: false })

    actions.archive(B)

    await vi.waitFor(() => expect(selectSession).toHaveBeenCalledWith(C))
    expect(clearActiveSession).not.toHaveBeenCalled()
  })

  it('stays on a page the reader opened while the archive ran', async () => {
    const place = { onSidebarPage: false }
    const { actions, navigate, selectSession, clearActiveSession } = actionsWith(place)

    actions.archive(B)
    expect(selectSession).toHaveBeenCalledWith(C)
    place.onSidebarPage = true

    await vi.waitFor(() => expect(useSessionRemovalStore.getState().removals.size).toBe(0))
    expect(selectSession).toHaveBeenCalledOnce()
    expect(clearActiveSession).not.toHaveBeenCalled()
    expect(navigate).not.toHaveBeenCalled()
  })

  it('opens the neighbour when the reader went back to the Session while the archive ran', async () => {
    const place = { onSidebarPage: true }
    const { actions, reopen, selectSession } = actionsWith(place)

    actions.archive(B)
    place.onSidebarPage = false
    reopen()

    await vi.waitFor(() => expect(selectSession).toHaveBeenCalledWith(C))
  })

  it('resolves the Undo toast title from sessionById when chat.sessions omits an unpinned Worker', async () => {
    const workerId = SessionId('unpinned-worker')
    useChatStore.setState({
      sessions: [],
      sessionById: new Map([
        [
          workerId,
          {
            id: workerId,
            title: 'Background research worker',
            projectPath: '/repo',
            createdAt: 1,
            updatedAt: 2,
            messages: [],
          },
        ],
      ]),
    })
    const { actions, showActionToast } = actionsWith({ onSidebarPage: false })

    actions.archive(workerId)

    await vi.waitFor(() =>
      expect(showActionToast).toHaveBeenCalledWith(
        expect.objectContaining({ message: 'Archived “Background research worker”' }),
      ),
    )
  })
})
