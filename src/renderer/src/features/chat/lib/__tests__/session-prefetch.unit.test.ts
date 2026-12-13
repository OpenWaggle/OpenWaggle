import { MessageId, SessionBranchId, SessionId, SupportedModelId } from '@shared/types/brand'
import type { SessionDetail, SessionSummary, SessionWorkspace } from '@shared/types/session'
import type { QueryClient } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useSessionStore } from '@/features/sessions/state'
import { createRendererQueryClient } from '@/queries/query-client'
import { useChatStore } from '../../state/chat-store'
import { prefetchSession } from '../session-prefetch'

const mockApi = vi.hoisted(() => ({
  getSessionDetail: vi.fn(),
  getSessionWorkspace: vi.fn(),
  querySessionControl: vi.fn(),
  getSessionMcpEnabled: vi.fn(),
  listExtensionContributions: vi.fn(),
  listGitBranches: vi.fn(),
  listSessionCatalogPage: vi.fn(async () => ({ sessions: [] })),
  listPinnedSessions: vi.fn(async () => []),
  listSessionsByIds: vi.fn(async () => []),
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi(mockApi),
}))

/*
 * Pointing at a Session row reads what its open shows (#fix: the chat flashed an empty transcript,
 * "Loading session draft…" and "Select model" for a frame on a Session's first open).
 */

const SHOWN = SessionId('prefetch-shown')

function detail(id: SessionId) {
  return {
    id,
    title: String(id),
    projectPath: '/p',
    createdAt: 1,
    updatedAt: 2,
    executionModel: SupportedModelId('openai/gpt-5'),
    messages: [{ id: MessageId(`${id}-m`), role: 'user' as const, parts: [], createdAt: 1 }],
  } satisfies SessionDetail
}

function workspace(id: SessionId) {
  const result: SessionWorkspace = {
    tree: {
      session: { id, title: String(id), projectPath: '/p', createdAt: 1, updatedAt: 2 },
      nodes: [],
      branches: [
        {
          id: SessionBranchId(`${id}:main`),
          sessionId: id,
          sourceNodeId: null,
          headNodeId: null,
          name: 'main',
          isMain: true,
          createdAt: 1,
          updatedAt: 2,
        },
      ],
      branchStates: [],
      uiState: null,
    },
    activeBranchId: SessionBranchId(`${id}:main`),
    activeNodeId: null,
    transcriptPath: [],
  }
  return result
}

function deferred<T>() {
  let resolve: (value: T) => void = () => {}
  const promise = new Promise<T>((settle) => {
    resolve = settle
  })
  return { promise, resolve }
}

const OPENING = { branchId: null, nodeId: null }
const summary: SessionSummary = {
  id: SHOWN,
  title: 'shown',
  projectPath: '/p',
  createdAt: 1,
  updatedAt: 2,
}

async function settle() {
  for (let index = 0; index < 5; index += 1) await new Promise((resolve) => setTimeout(resolve))
}

function open(id: SessionId) {
  useChatStore.getState().setActiveSession(id)
  return useSessionStore.getState().showSessionWorkspace(id, OPENING)
}

let queryClient: QueryClient

describe('prefetchSession', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    queryClient = createRendererQueryClient()
    mockApi.querySessionControl.mockResolvedValue({ outcome: { kind: 'queue', items: [] } })
    mockApi.getSessionMcpEnabled.mockResolvedValue(true)
    mockApi.listExtensionContributions.mockResolvedValue({ contributions: [] })
    mockApi.listGitBranches.mockResolvedValue({ currentBranch: 'main', branches: [] })
    useChatStore.setState({
      sessions: [summary],
      sessionById: new Map([[SHOWN, detail(SHOWN)]]),
      missingSessionIds: new Set(),
      draftSession: null,
      activeSessionId: SHOWN,
      activeSession: detail(SHOWN),
      error: null,
    })
    const shownWorkspace = workspace(SHOWN)
    useSessionStore.setState({
      activeWorkspace: shownWorkspace,
      activeSessionTree: shownWorkspace.tree,
      draftBranch: null,
      error: null,
    })
  })

  it('never changes the active Session or what is shown', async () => {
    const target = SessionId('prefetch-never-shown')
    mockApi.getSessionDetail.mockResolvedValue(detail(target))
    mockApi.getSessionWorkspace.mockResolvedValue(workspace(target))
    const chatBefore = useChatStore.getState()
    const sessionsBefore = useSessionStore.getState()

    prefetchSession({ sessionId: target, projectPath: '/p' }, queryClient)
    await settle()

    const chat = useChatStore.getState()
    const sessions = useSessionStore.getState()
    expect(chat.activeSessionId).toBe(SHOWN)
    expect(chat.activeSession).toBe(chatBefore.activeSession)
    expect(chat.sessions).toBe(chatBefore.sessions)
    expect(chat.draftSession).toBeNull()
    expect(sessions.activeWorkspace).toBe(sessionsBefore.activeWorkspace)
    expect(sessions.activeSessionTree).toBe(sessionsBefore.activeSessionTree)
    expect(chat.sessionById.get(target)).toMatchObject({ id: target })
  })

  it('opens a prefetched Session with its detail on the first state, before any read', async () => {
    const target = SessionId('prefetch-landed')
    mockApi.getSessionDetail.mockResolvedValue(detail(target))
    mockApi.getSessionWorkspace.mockResolvedValue(workspace(target))
    prefetchSession({ sessionId: target, projectPath: '/p' }, queryClient)
    await settle()
    // The open's revalidating reads never land: what it shows came from the prefetch.
    mockApi.getSessionDetail.mockReturnValue(deferred<SessionDetail>().promise)
    mockApi.getSessionWorkspace.mockReturnValue(deferred<SessionWorkspace>().promise)
    const states: { id: SessionId | null; shown: SessionDetail | null }[] = []
    const unsubscribe = useChatStore.subscribe((state) => {
      states.push({ id: state.activeSessionId, shown: state.activeSession })
    })

    await open(target)
    unsubscribe()

    // The first state with the Session open already shows it: no empty transcript,
    // "Loading session draft…" or "Select model" frame.
    expect(states[0]).toMatchObject({ id: target, shown: { id: target } })
    expect(useSessionStore.getState().activeWorkspace?.tree.session.id).toBe(target)
  })

  it('shares the reads still in flight with an open', async () => {
    const target = SessionId('prefetch-in-flight')
    const detailRead = deferred<SessionDetail>()
    const workspaceRead = deferred<SessionWorkspace>()
    mockApi.getSessionDetail.mockReturnValue(detailRead.promise)
    mockApi.getSessionWorkspace.mockReturnValue(workspaceRead.promise)

    prefetchSession({ sessionId: target, projectPath: '/p' }, queryClient)
    await Promise.resolve()
    const opened = open(target)
    detailRead.resolve(detail(target))
    workspaceRead.resolve(workspace(target))
    await opened
    await settle()

    expect(mockApi.getSessionDetail).toHaveBeenCalledOnce()
    expect(mockApi.getSessionWorkspace).toHaveBeenCalledOnce()
    expect(useChatStore.getState().activeSession?.id).toBe(target)
    expect(useSessionStore.getState().activeWorkspace?.tree.session.id).toBe(target)
  })

  it('reads each thing once, and nothing for a Session already cached or open', async () => {
    const target = SessionId('prefetch-once')
    mockApi.getSessionDetail.mockResolvedValue(detail(target))
    mockApi.getSessionWorkspace.mockResolvedValue(workspace(target))

    prefetchSession({ sessionId: target, projectPath: '/p-once' }, queryClient)
    prefetchSession({ sessionId: target, projectPath: '/p-once' }, queryClient)
    await settle()
    prefetchSession({ sessionId: target, projectPath: '/p-once' }, queryClient)
    prefetchSession({ sessionId: SHOWN, projectPath: '/p' }, queryClient)
    await settle()

    expect(mockApi.getSessionDetail).toHaveBeenCalledOnce()
    expect(mockApi.getSessionWorkspace).toHaveBeenCalledOnce()
    expect(mockApi.querySessionControl).toHaveBeenCalledOnce()
    expect(mockApi.getSessionMcpEnabled).toHaveBeenCalledOnce()
    expect(mockApi.listExtensionContributions).toHaveBeenCalledOnce()
    expect(mockApi.listGitBranches).toHaveBeenCalledOnce()
  })

  it('drops a reply the Session changed after, and caches nothing for a Session gone', async () => {
    const renamed = SessionId('prefetch-renamed')
    const gone = SessionId('prefetch-gone')
    const renamedRead = deferred<SessionDetail>()
    mockApi.getSessionDetail.mockImplementation((id: SessionId) =>
      id === renamed ? renamedRead.promise : Promise.resolve(null),
    )
    mockApi.getSessionWorkspace.mockResolvedValue(null)

    prefetchSession({ sessionId: renamed, projectPath: '/p' }, queryClient)
    prefetchSession({ sessionId: gone, projectPath: '/p' }, queryClient)
    await Promise.resolve()
    useChatStore.getState().applySessionTitle(renamed, 'New title')
    renamedRead.resolve(detail(renamed))
    await settle()

    const { sessionById, missingSessionIds } = useChatStore.getState()
    expect(sessionById.has(renamed)).toBe(false)
    expect(sessionById.has(gone)).toBe(false)
    expect(missingSessionIds.has(gone)).toBe(false)
  })
})
