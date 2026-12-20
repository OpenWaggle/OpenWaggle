import { SessionId, SupportedModelId } from '@shared/types/brand'
import type { SessionSummary } from '@shared/types/session'
import { QueryClient } from '@tanstack/react-query'
import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createSidebarProjectActions,
  type SidebarProjectActionDeps,
  sessionsInDeletionOrder,
} from '../sidebar-project-actions'

const apiMocks = vi.hoisted(() => ({
  archiveSession: vi.fn(),
  beginProjectRemoval: vi.fn(),
  cancelAgent: vi.fn(),
  closeBrowserPreview: vi.fn(),
  countOwnedChatFolders: vi.fn(async () => 0),
  deleteSession: vi.fn(),
  listActiveRuns: vi.fn(),
  listSessionsByIds: vi.fn(),
  querySessionControl: vi.fn(),
  showConfirm: vi.fn(),
  unregisterBrowserPreviewOwner: vi.fn(),
}))

vi.mock('@/shared/lib/ipc', () => ({ api: apiMocks }))

const PROJECT_PATH = '/repo/project'

function summary(id: SessionId, archived = false) {
  return {
    id,
    title: String(id),
    projectPath: PROJECT_PATH,
    archived,
    createdAt: 1,
    updatedAt: 1,
  } satisfies SessionSummary
}

function deps() {
  return fromPartial<SidebarProjectActionDeps>({
    activeSessionId: null,
    clearTransientDraftContext: vi.fn(),
    displayProjectName: () => 'Project',
    expandProject: vi.fn(),
    loadChatSessions: vi.fn().mockResolvedValue(undefined),
    loadSessionTrees: vi.fn().mockResolvedValue(undefined),
    navigate: vi.fn(),
    projectPath: null,
    refreshGit: vi.fn(),
    removeProjectReferences: vi.fn().mockResolvedValue(undefined),
    selectFolder: vi.fn(),
    setProjectDisplayName: vi.fn(),
    setProjectPath: vi.fn(),
    showToast: vi.fn(),
    startDraftSession: vi.fn(),
    clearActiveSession: vi.fn(),
    getActiveSessionId: () => null,
    isOnSidebarPage: () => false,
  })
}

describe('sidebar project actions over paged catalogs', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    apiMocks.archiveSession.mockResolvedValue(undefined)
    apiMocks.beginProjectRemoval.mockResolvedValue(undefined)
    apiMocks.cancelAgent.mockResolvedValue(undefined)
    apiMocks.closeBrowserPreview.mockResolvedValue(undefined)
    apiMocks.unregisterBrowserPreviewOwner.mockResolvedValue(undefined)
    apiMocks.deleteSession.mockResolvedValue({ keptChatFolders: [] })
    apiMocks.listActiveRuns.mockResolvedValue([])
    apiMocks.showConfirm.mockResolvedValue(true)
  })

  it('archives every project Session without requiring sidebar preloading', async () => {
    const ids = Array.from({ length: 129 }, (_, index) => SessionId(`session-${index}`))
    apiMocks.querySessionControl.mockImplementation(
      async (request: { query: { archived?: boolean; cursor?: string } }) => ({
        contractVersion: 2,
        requestId: 'paged-project-sessions',
        outcome: {
          operation: 'list',
          sessions: request.query.archived
            ? []
            : (request.query.cursor ? ids.slice(100) : ids.slice(0, 100)).map((id) => ({
                sessionId: id,
                title: String(id),
                projectPath: PROJECT_PATH,
                archived: false,
                createdAt: 1,
                updatedAt: 1,
                lineageRole: 'independent' as const,
                directWorkerCount: 0,
              })),
          ...(!request.query.archived && !request.query.cursor ? { nextCursor: 'page-2' } : {}),
        },
      }),
    )
    apiMocks.listSessionsByIds.mockImplementation(async (pageIds: readonly SessionId[]) =>
      pageIds.map((id) => summary(id)),
    )
    let inFlight = 0
    let peakInFlight = 0
    apiMocks.archiveSession.mockImplementation(async () => {
      inFlight += 1
      peakInFlight = Math.max(peakInFlight, inFlight)
      await Promise.resolve()
      inFlight -= 1
    })
    const actions = createSidebarProjectActions(deps())

    actions.archiveSessions(PROJECT_PATH, [])

    await vi.waitFor(() => expect(apiMocks.archiveSession).toHaveBeenCalledTimes(129))
    expect(apiMocks.showConfirm).toHaveBeenCalledWith(
      expect.stringContaining('Archive 129 sessions'),
      'Project: Project',
    )
    expect(peakInFlight).toBeLessThanOrEqual(8)
    expect(apiMocks.querySessionControl).toHaveBeenCalledTimes(3)
    expect(apiMocks.listSessionsByIds).toHaveBeenCalledTimes(2)
    expect(apiMocks.unregisterBrowserPreviewOwner).toHaveBeenCalledTimes(129)
  })

  it('reports partial project mutations after attempting every Session', async () => {
    const ids = [SessionId('partial-a'), SessionId('partial-b'), SessionId('partial-c')]
    apiMocks.querySessionControl.mockImplementation(
      async (request: { query: { archived?: boolean } }) => ({
        contractVersion: 2,
        requestId: 'partial-project-sessions',
        outcome: {
          operation: 'list',
          sessions: request.query.archived
            ? []
            : ids.map((id) => ({
                sessionId: id,
                title: String(id),
                projectPath: PROJECT_PATH,
                archived: false,
                createdAt: 1,
                updatedAt: 1,
                lineageRole: 'independent' as const,
                directWorkerCount: 0,
              })),
        },
      }),
    )
    apiMocks.listSessionsByIds.mockResolvedValue(ids.map((id) => summary(id)))
    apiMocks.archiveSession.mockImplementation(async (id: SessionId) => {
      if (id === ids[1]) throw new Error('connection failed')
    })
    const dependencies = deps()
    const actions = createSidebarProjectActions(dependencies)

    actions.archiveSessions(PROJECT_PATH, [])

    await vi.waitFor(() => expect(apiMocks.archiveSession).toHaveBeenCalledTimes(3))
    await vi.waitFor(() =>
      expect(dependencies.showToast).toHaveBeenCalledWith(
        expect.stringContaining('2 of 3 operations completed; 1 failed'),
      ),
    )
  })

  it('hydrates active and archived pages before ordered project removal', async () => {
    const queenId = SessionId('queen')
    const workerId = SessionId('worker')
    const deleted = new Set<SessionId>()
    apiMocks.deleteSession.mockImplementation(async (id: SessionId) => {
      deleted.add(id)
      return { keptChatFolders: [] }
    })
    apiMocks.querySessionControl.mockImplementation(
      async (request: { query: { archived?: boolean } }) => ({
        contractVersion: 2,
        requestId: 'remove-project-sessions',
        outcome: {
          operation: 'list',
          sessions: [
            {
              sessionId: request.query.archived ? workerId : queenId,
              title: request.query.archived ? 'Worker' : 'Queen',
              projectPath: PROJECT_PATH,
              archived: request.query.archived === true,
              createdAt: 1,
              updatedAt: 1,
              lineageRole: request.query.archived ? 'worker' : 'queen',
              directWorkerCount: request.query.archived ? 0 : 1,
            },
          ].filter((listed) => !deleted.has(listed.sessionId)),
        },
      }),
    )
    apiMocks.listSessionsByIds.mockImplementation(async (ids: readonly SessionId[]) =>
      ids.map((id) =>
        id === workerId
          ? {
              ...summary(workerId, true),
              lineage: {
                role: 'worker' as const,
                parentSessionId: queenId,
                directWorkerCount: 0,
                activeDirectWorkerCount: 0,
              },
            }
          : summary(queenId),
      ),
    )
    apiMocks.listActiveRuns.mockResolvedValue([
      {
        sessionId: queenId,
        model: SupportedModelId('openai/gpt-5'),
        mode: 'classic',
        startedAt: 1,
      },
    ])
    const actionDeps = deps()
    const actions = createSidebarProjectActions(actionDeps)

    actions.remove(PROJECT_PATH)

    await vi.waitFor(() => expect(apiMocks.deleteSession).toHaveBeenCalledTimes(2))
    expect(apiMocks.cancelAgent).toHaveBeenCalledWith(queenId)
    expect(apiMocks.deleteSession).toHaveBeenNthCalledWith(1, workerId, { removingProject: true })
    expect(apiMocks.unregisterBrowserPreviewOwner).toHaveBeenCalledWith(String(workerId))
    expect(apiMocks.unregisterBrowserPreviewOwner).toHaveBeenCalledWith(String(queenId))
    expect(apiMocks.deleteSession).toHaveBeenNthCalledWith(2, queenId, { removingProject: true })
    expect(actionDeps.removeProjectReferences).toHaveBeenCalledWith(PROJECT_PATH)
  })

  it('orders an unlimited-depth Worker chain without using the call stack', () => {
    const depth = 20_000
    const sessions = Array.from({ length: depth }, (_, index) => {
      const id = SessionId(`deep-${index}`)
      return {
        ...summary(id),
        ...(index === 0
          ? {}
          : {
              lineage: {
                role: 'worker' as const,
                parentSessionId: SessionId(`deep-${index - 1}`),
                hiveRootSessionId: SessionId('deep-0'),
                directWorkerCount: index === depth - 1 ? 0 : 1,
                activeDirectWorkerCount: 0,
              },
            }),
      } satisfies SessionSummary
    })

    const ordered = sessionsInDeletionOrder(sessions)

    expect(ordered).toHaveLength(depth)
    expect(ordered[0]?.id).toBe(SessionId(`deep-${depth - 1}`))
    expect(ordered.at(-1)?.id).toBe(SessionId('deep-0'))
  })
})

describe('bulk archive and the open session', () => {
  function pageOf(ids: readonly SessionId[]) {
    apiMocks.querySessionControl.mockImplementation(
      async (request: { query: { archived?: boolean } }) => ({
        contractVersion: 2,
        requestId: 'bulk-archive',
        outcome: {
          operation: 'list',
          sessions: request.query.archived
            ? []
            : ids.map((id) => ({
                sessionId: id,
                title: String(id),
                projectPath: PROJECT_PATH,
                archived: false,
                createdAt: 1,
                updatedAt: 1,
                lineageRole: 'independent' as const,
                directWorkerCount: 0,
              })),
        },
      }),
    )
    apiMocks.listSessionsByIds.mockImplementation(async (pageIds: readonly SessionId[]) =>
      pageIds.map((id) => summary(id)),
    )
  }

  beforeEach(() => {
    vi.clearAllMocks()
    apiMocks.archiveSession.mockResolvedValue(undefined)
    apiMocks.unregisterBrowserPreviewOwner.mockResolvedValue(undefined)
    apiMocks.showConfirm.mockResolvedValue(true)
  })

  it.each([
    ['still open in the archived project', 'bulk-a', false, true, true],
    ['left for a Sidebar page, which stays open', 'bulk-a', true, true, false],
    ['opened elsewhere while the archives ran', 'elsewhere', false, false, false],
  ])('checks the live open session: %s', async (_case, liveActive, onPage, forgets, leaves) => {
    pageOf([SessionId('bulk-a'), SessionId('bulk-b')])
    const showToast = vi.fn()
    const projectDeps = {
      ...deps(),
      showToast,
      activeSessionId: 'bulk-a',
      getActiveSessionId: () => liveActive,
      isOnSidebarPage: () => onPage,
      queryClient: new QueryClient(),
    }
    const actions = createSidebarProjectActions(projectDeps)

    actions.archiveSessions(PROJECT_PATH, [])

    await vi.waitFor(() => expect(apiMocks.archiveSession).toHaveBeenCalledTimes(2))
    await vi.waitFor(() => expect(projectDeps.loadChatSessions).toHaveBeenCalled())
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(projectDeps.clearActiveSession).toHaveBeenCalledTimes(forgets ? 1 : 0)
    expect(projectDeps.navigate).toHaveBeenCalledTimes(leaves ? 1 : 0)
    expect(showToast.mock.calls).toEqual([])
    expect(projectDeps.startDraftSession).not.toHaveBeenCalled()
  })
})
