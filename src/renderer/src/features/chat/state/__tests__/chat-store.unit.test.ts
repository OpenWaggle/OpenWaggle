import { SessionId } from '@shared/types/brand'
import type { SessionCatalogPage, SessionDetail, SessionSummary } from '@shared/types/session'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useSessionStore } from '@/features/sessions/state'
import { terminalInputDispatcher, useTerminalStore } from '@/features/terminal'
import { useBackgroundRunStore } from '../background-run-store'
import { useChatStore } from '../chat-store'

// ── Mocks ────────────────────────────────────────────────────

const mockApi = {
  listSessionCatalogPage: vi.fn<
    (..._args: [boolean, number, string?]) => Promise<SessionCatalogPage>
  >(async (..._args: [boolean, number, string?]) => ({ sessions: [] })),
  listPinnedSessions: vi.fn(async () => []),
  listSessionsByIds: vi.fn<(_ids: readonly SessionId[]) => Promise<SessionSummary[]>>(
    async (_ids: readonly SessionId[]) => [],
  ),
  getSessionTree: vi.fn(async (..._args: unknown[]) => null),
  getSessionDetail: vi.fn(),
  createSession: vi.fn(),
  deleteSession: vi.fn(),
  unregisterBrowserPreviewOwner: vi.fn(async (_ownerKey: string) => undefined),
}

vi.mock('@/shared/lib/ipc', () => ({
  api: {
    listSessionCatalogPage: (archived: boolean, limit: number, cursor?: string) =>
      mockApi.listSessionCatalogPage(archived, limit, cursor),
    listPinnedSessions: () => mockApi.listPinnedSessions(),
    listSessionsByIds: (ids: readonly SessionId[]) => mockApi.listSessionsByIds(ids),
    getSessionTree: (...args: unknown[]) => mockApi.getSessionTree(...args),
    getSessionDetail: (...args: unknown[]) => mockApi.getSessionDetail(...args),
    createSession: (...args: unknown[]) => mockApi.createSession(...args),
    deleteSession: (...args: unknown[]) => mockApi.deleteSession(...args),
    unregisterBrowserPreviewOwner: (ownerKey: string) =>
      mockApi.unregisterBrowserPreviewOwner(ownerKey),
  },
}))

// ── Helpers ──────────────────────────────────────────────────

function resetStore() {
  useChatStore.setState({
    sessions: [],
    sessionById: new Map<SessionId, SessionDetail>(),
    missingSessionIds: new Set<SessionId>(),
    draftSession: null,
    activeSessionId: null,
    activeSession: null,
    error: null,
  })
  useSessionStore.setState({
    sessions: [],
    activeSessionTree: null,
    activeWorkspace: null,
    draftBranch: null,
    error: null,
  })
  useTerminalStore.setState({ groups: {}, activity: {}, portPreviews: {}, exits: {} })
}

function makeSessionDetail(id: SessionId, title = 'Session') {
  return {
    id,
    title,
    projectPath: null,
    messages: [],
    createdAt: 1,
    updatedAt: 1,
  }
}

// ── Tests ────────────────────────────────────────────────────

describe('useChatStore unit', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resetStore()
  })

  afterEach(() => {
    resetStore()
  })

  describe('initial state', () => {
    it('has null activeSessionId', () => {
      expect(useChatStore.getState().activeSessionId).toBeNull()
    })
  })

  describe('setActiveSessionId', () => {
    it('sets the active session from the local cache synchronously, then reads it again', async () => {
      const id = SessionId('test-session-id')
      const session = makeSessionDetail(id)
      useChatStore.getState().upsertSession(session)
      // The `pi` CLI continued it while another Session was shown.
      const continued = { ...makeSessionDetail(id), updatedAt: 2 }
      mockApi.getSessionDetail.mockResolvedValueOnce(continued)

      useChatStore.getState().setActiveSessionId(id)

      expect(useChatStore.getState().activeSessionId).toBe(id)
      expect(useChatStore.getState().activeSession).toBe(session)
      await vi.waitFor(() => expect(useChatStore.getState().activeSession).toEqual(continued))
      expect(mockApi.getSessionDetail).toHaveBeenCalledWith(id)
    })

    it('opens an uncached Session with one detail read, leaving its tree to the view', async () => {
      const id = SessionId('opened-session-id')
      mockApi.getSessionDetail.mockResolvedValueOnce(makeSessionDetail(id))

      useChatStore.getState().setActiveSessionId(id)

      await vi.waitFor(() => expect(useChatStore.getState().activeSession?.id).toBe(id))
      // Its catalog entry alone is read: the page lists no Worker, so it may not hold it.
      await vi.waitFor(() => expect(mockApi.listSessionsByIds).toHaveBeenCalledWith([id]))
      await new Promise((resolve) => setTimeout(resolve, 250))
      expect(mockApi.listSessionCatalogPage).not.toHaveBeenCalled()
      expect(mockApi.getSessionDetail).toHaveBeenCalledOnce()
      expect(mockApi.getSessionTree).not.toHaveBeenCalled()
    })

    it('sets to null', () => {
      const id = SessionId('test-session-id')
      useChatStore.getState().setActiveSessionId(id)
      useChatStore.getState().setActiveSessionId(null)
      expect(useChatStore.getState().activeSessionId).toBeNull()
      expect(useChatStore.getState().activeSession).toBeNull()
    })
  })

  describe('startDraftSession', () => {
    it('sets activeSessionId to null and records the draft project', () => {
      const id = SessionId('test-session-id')
      useChatStore.getState().setActiveSessionId(id)
      useChatStore.getState().startDraftSession('/test/project')
      expect(useChatStore.getState().activeSessionId).toBeNull()
      expect(useChatStore.getState().draftSession).toEqual({ projectPath: '/test/project' })
    })
  })

  describe('createSession', () => {
    it('creates a session and sets the active id', async () => {
      const fakeConv = makeSessionDetail(SessionId('new-session-id'), 'New session')
      mockApi.createSession.mockResolvedValue(fakeConv)

      const result = await useChatStore.getState().createSession('/test/project')
      expect(result).toBe('new-session-id')
      expect(useChatStore.getState().activeSessionId).toBe('new-session-id')
      expect(useChatStore.getState().draftSession).toBeNull()
      expect(mockApi.createSession).toHaveBeenCalledWith('/test/project')
    })

    it('throws when api call fails', async () => {
      mockApi.createSession.mockRejectedValue(new Error('API error'))

      await expect(useChatStore.getState().createSession('/test/project')).rejects.toThrow(
        'API error',
      )
    })
  })

  describe('deleteSession', () => {
    it('clears active state and prevents deleted sessions from being reselected', async () => {
      const id = SessionId('delete-session-id')
      const session = makeSessionDetail(id)
      useChatStore.getState().upsertSession(session)
      mockApi.getSessionDetail.mockResolvedValueOnce(session)
      useChatStore.getState().setActiveSessionId(id)
      await vi.waitFor(() => expect(mockApi.getSessionDetail).toHaveBeenCalledTimes(1))
      mockApi.getSessionDetail.mockClear()
      mockApi.deleteSession.mockResolvedValueOnce(undefined)

      await useChatStore.getState().deleteSession(id)
      useChatStore.getState().setActiveSessionId(id)

      expect(useChatStore.getState().activeSessionId).toBeNull()
      expect(useChatStore.getState().activeSession).toBeNull()
      expect(useChatStore.getState().missingSessionIds.has(id)).toBe(true)
      expect(mockApi.getSessionDetail).not.toHaveBeenCalled()
    })

    it.each([
      {
        deleted: 'another Session',
        deletedId: SessionId('delete-other'),
        treeRefreshes: [[SessionId('delete-open')]],
        catalogLoads: 0,
      },
      {
        deleted: 'the open Session',
        deletedId: SessionId('delete-open'),
        treeRefreshes: [],
        catalogLoads: 1,
      },
    ])(
      'after deleting $deleted, refreshes the open tree with the catalog only while one is open (issue 547)',
      async ({ deletedId, treeRefreshes, catalogLoads }) => {
        const openId = SessionId('delete-open')
        const sessionStore = useSessionStore.getState()
        const loadSessions = vi.fn(async () => undefined)
        const refreshSessionsAndTree = vi.fn(async () => undefined)
        useSessionStore.setState({ loadSessions, refreshSessionsAndTree })
        try {
          useChatStore.getState().upsertSession(makeSessionDetail(openId))
          useChatStore.getState().upsertSession(makeSessionDetail(SessionId('delete-other')))
          useChatStore.setState({ activeSessionId: openId })
          mockApi.deleteSession.mockResolvedValueOnce(undefined)

          await useChatStore.getState().deleteSession(deletedId)

          expect(refreshSessionsAndTree.mock.calls).toEqual(treeRefreshes)
          expect(loadSessions).toHaveBeenCalledTimes(catalogLoads)
        } finally {
          useSessionStore.setState({
            loadSessions: sessionStore.loadSessions,
            refreshSessionsAndTree: sessionStore.refreshSessionsAndTree,
          })
        }
      },
    )

    it('drops the render snapshot of a deleted session', async () => {
      const id = SessionId('delete-session-id')
      useChatStore.getState().upsertSession(makeSessionDetail(id))
      useBackgroundRunStore
        .getState()
        .applyRunRenderEvent(id, { type: 'agent_start', runId: 'run-1', timestamp: 1 })
      mockApi.deleteSession.mockResolvedValueOnce(undefined)

      await useChatStore.getState().deleteSession(id)

      expect(useBackgroundRunStore.getState().getRunRenderSnapshot(id)).toBeNull()
    })

    it('keeps the Session until the Host deleted it', async () => {
      const id = SessionId('delete-session-id')
      const deletion = Promise.withResolvers<undefined>()
      useChatStore.getState().upsertSession(makeSessionDetail(id))
      mockApi.deleteSession.mockReturnValueOnce(deletion.promise)

      const deleting = useChatStore.getState().deleteSession(id)

      expect(useChatStore.getState().sessionById.has(id)).toBe(true)
      expect(useChatStore.getState().missingSessionIds.has(id)).toBe(false)
      deletion.resolve(undefined)
      await deleting
      expect(useChatStore.getState().sessionById.has(id)).toBe(false)
      expect(useChatStore.getState().missingSessionIds.has(id)).toBe(true)
    })

    it('throws and keeps the Session when api deletion fails', async () => {
      const id = SessionId('delete-session-id')
      const session = makeSessionDetail(id)
      const clearInputOwner = vi.spyOn(terminalInputDispatcher, 'clearOwner')
      useChatStore.getState().upsertSession(session)
      useChatStore.getState().setActiveSessionId(id)
      mockApi.deleteSession.mockRejectedValueOnce(new Error('Delete failed'))

      await expect(useChatStore.getState().deleteSession(id)).rejects.toThrow('Delete failed')

      expect(useChatStore.getState().sessions).toEqual([
        {
          id,
          title: 'Session',
          projectPath: null,
          messageCount: 0,
          archived: undefined,
          createdAt: 1,
          updatedAt: 1,
        },
      ])
      expect(useChatStore.getState().activeSessionId).toBe(id)
      expect(useChatStore.getState().activeSession).toBe(session)
      expect(useChatStore.getState().missingSessionIds.has(id)).toBe(false)
      expect(clearInputOwner).not.toHaveBeenCalled()
      clearInputOwner.mockRestore()
    })

    it('clears active state when a refreshed session no longer exists', async () => {
      const id = SessionId('missing-session-id')
      useChatStore.getState().setActiveSessionId(id)
      mockApi.getSessionDetail.mockResolvedValueOnce(null)

      await useChatStore.getState().refreshSession(id)

      expect(useChatStore.getState().activeSessionId).toBeNull()
      expect(useChatStore.getState().activeSession).toBeNull()
      expect(useChatStore.getState().missingSessionIds.has(id)).toBe(true)
    })
  })

  describe('updateSessionTitle', () => {
    it('does not refresh the active tree for non-active session title updates', async () => {
      const activeId = SessionId('active-session-id')
      const inactiveId = SessionId('inactive-session-id')
      useChatStore.getState().upsertSession(makeSessionDetail(activeId, 'Active'))
      useChatStore.getState().upsertSession(makeSessionDetail(inactiveId, 'Inactive'))
      useChatStore.getState().setActiveSessionId(activeId)

      useChatStore.getState().updateSessionTitle(inactiveId, 'Inactive renamed')
      await new Promise((resolve) => setTimeout(resolve, 0))

      expect(mockApi.listSessionCatalogPage).toHaveBeenCalled()
      expect(mockApi.getSessionTree).not.toHaveBeenCalledWith(inactiveId)
    })

    it('refreshes the active tree for active session title updates', async () => {
      const activeId = SessionId('active-session-id')
      useChatStore.getState().upsertSession(makeSessionDetail(activeId, 'Active'))
      useChatStore.getState().setActiveSessionId(activeId)

      useChatStore.getState().updateSessionTitle(activeId, 'Active renamed')

      // A tree read waits a moment for a workspace read that would carry it.
      await vi.waitFor(() => expect(mockApi.getSessionTree).toHaveBeenCalledWith(activeId))
    })
  })
})
