import { SessionId } from '@shared/types/brand'
import type { SessionSummary } from '@shared/types/session'
import { QueryClient } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createSidebarProjectActions } from '../sidebar-project-actions'

/**
 * A Chat moved to the project keeps the Workers it had in its Chat folder, in no project, and owns
 * that folder (ADR 0076). Remove project failed on it, since it left those Workers out and the
 * Host refuses to delete a Session with Workers, and said nothing when the Trash refused a folder.
 */

/** Removing a project keeps discovered Pi sessions listable if the folder is added back. */
const REMOVING_PROJECT = { removingProject: true }
const KEPT_FOLDER = '/home/.openwaggle/chats/2026-12-04-plan-the-trip-1a2b3c4d'

const api = vi.hoisted(() => ({
  querySessionControl: vi.fn(),
  listSessionsByIds: vi.fn(),
  listActiveRuns: vi.fn(),
  cancelAgent: vi.fn(),
  deleteSession: vi.fn(),
  beginProjectRemoval: vi.fn(),
  countOwnedChatFolders: vi.fn(),
  showConfirm: vi.fn(),
  revealPath: vi.fn(),
}))
vi.mock('@/shared/lib/ipc', () => ({ api }))
vi.mock('@/shell/workspace-panel-cleanup', () => ({
  deleteWorkspaceOwner: vi.fn(async () => undefined),
  archiveWorkspaceOwner: vi.fn(async () => undefined),
}))

function worker(parent: string, directWorkerCount: number) {
  return {
    projectPath: null,
    lineage: {
      role: 'worker',
      parentSessionId: SessionId(parent),
      directWorkerCount,
      activeDirectWorkerCount: 0,
      delegationState: 'accepted',
    },
  } satisfies Partial<SessionSummary>
}

/** The project's Sessions, and under the moved Chat a Worker with a Worker of its own. */
const SESSIONS = new Map<string, Partial<SessionSummary>>([
  ['first', {}],
  ['moved-chat', { lineage: { role: 'queen', directWorkerCount: 1, activeDirectWorkerCount: 0 } }],
  ['chat-worker', worker('moved-chat', 1)],
  ['chat-grandworker', worker('chat-worker', 0)],
])
const WORKERS_BY_PARENT = new Map([
  ['moved-chat', ['chat-worker']],
  ['chat-worker', ['chat-grandworker']],
])

let projectIds: string[]
/** The Chat folders the Host reports it kept, by the Session whose deletion kept them. */
let keptFolders: Map<string, string>

function setup() {
  const deps = {
    activeSessionId: null,
    displayProjectName: () => 'Project',
    expandProject: vi.fn(),
    loadChatSessions: vi.fn(async () => undefined),
    loadSessionTrees: vi.fn(async () => undefined),
    navigate: vi.fn(async () => undefined),
    projectPath: '/project',
    queryClient: new QueryClient({ defaultOptions: { queries: { retry: false } } }),
    refreshGit: vi.fn(),
    removeProjectReferences: vi.fn(async () => undefined),
    selectFolder: vi.fn(async () => null),
    setProjectDisplayName: vi.fn(async () => undefined),
    setProjectPath: vi.fn(async () => undefined),
    showToast: vi.fn(),
    showPersistentToast: vi.fn(),
    startDraftSession: vi.fn(),
    clearActiveSession: vi.fn(),
    getActiveSessionId: () => null,
    isOnSidebarPage: () => false,
    clearTransientDraftContext: vi.fn(),
  } satisfies Parameters<typeof createSidebarProjectActions>[0]
  return { deps, actions: createSidebarProjectActions(deps) }
}

beforeEach(() => {
  vi.resetAllMocks()
  projectIds = ['first', 'moved-chat']
  keptFolders = new Map()
  api.querySessionControl.mockImplementation(
    async (request: { query: { archived?: boolean; parentSessionId?: string } }) => {
      const { archived, parentSessionId } = request.query
      const ids =
        parentSessionId === undefined
          ? archived
            ? []
            : projectIds
          : (WORKERS_BY_PARENT.get(parentSessionId) ?? [])
      return { outcome: { operation: 'list', sessions: ids.map((id) => ({ sessionId: id })) } }
    },
  )
  api.listSessionsByIds.mockImplementation(async (ids: readonly SessionId[]) =>
    ids.map((id) => ({
      id,
      title: String(id),
      projectPath: '/project',
      createdAt: 1,
      updatedAt: 1,
      ...SESSIONS.get(String(id)),
    })),
  )
  api.listActiveRuns.mockResolvedValue([])
  api.deleteSession.mockImplementation(async (id: SessionId) => {
    projectIds = projectIds.filter((listed) => listed !== String(id))
    const path = keptFolders.get(String(id))
    return { keptChatFolders: path === undefined ? [] : [{ sessionId: id, path }] }
  })
  api.beginProjectRemoval.mockResolvedValue(undefined)
  api.countOwnedChatFolders.mockResolvedValue(1)
  api.showConfirm.mockResolvedValue(true)
  api.revealPath.mockResolvedValue(undefined)
})

describe('removing a project that holds a Chat moved there with its Workers', () => {
  it("counts the Chat's Workers and deletes the Chat, whose Hive goes with it", async () => {
    const { deps, actions } = setup()
    actions.remove('/project')
    await vi.waitFor(() => expect(deps.removeProjectReferences).toHaveBeenCalledWith('/project'))

    expect(api.showConfirm).toHaveBeenCalledWith(
      'Remove Project and delete its 4 sessions?',
      expect.stringContaining('The chat folder of 1 session moved here from Chats moves'),
    )
    expect(api.deleteSession.mock.calls).toEqual([
      [SessionId('first'), REMOVING_PROJECT],
      [SessionId('moved-chat'), REMOVING_PROJECT],
    ])
    expect(deps.showToast).not.toHaveBeenCalled()
    expect(deps.showPersistentToast).not.toHaveBeenCalled()
  })

  // The row Delete says where a folder the Trash refused stayed; Remove project said nothing,
  // though its confirmation said the folder moves to the Trash.
  it('says where a chat folder the Trash refused stayed, with a way to reveal it', async () => {
    keptFolders.set('moved-chat', KEPT_FOLDER)
    const { deps, actions } = setup()
    actions.remove('/project')
    await vi.waitFor(() => expect(deps.showPersistentToast).toHaveBeenCalledOnce())

    const toast = deps.showPersistentToast.mock.calls[0]?.[0]
    expect(toast).toMatchObject({
      message: `Deleted, but the chat folder could not be moved to the Trash. It is still at ${KEPT_FOLDER}.`,
      variant: 'error',
      persistent: true,
      action: { label: 'Reveal in Finder' },
    })
    toast?.action?.onClick()
    expect(api.revealPath).toHaveBeenCalledWith(KEPT_FOLDER)
    expect(deps.removeProjectReferences).toHaveBeenCalledWith('/project')
  })

  it('names a folder the Trash refused even when a later deletion stops the removal', async () => {
    projectIds = ['moved-chat', 'first']
    api.deleteSession.mockImplementationOnce(async (id: SessionId) => ({
      keptChatFolders: [{ sessionId: id, path: KEPT_FOLDER }],
    }))
    api.deleteSession.mockImplementationOnce(async () => {
      throw new Error('Now active')
    })
    const { deps, actions } = setup()
    actions.remove('/project')
    await vi.waitFor(() =>
      expect(deps.showToast).toHaveBeenCalledWith(expect.stringContaining('Now active')),
    )

    expect(deps.showPersistentToast).toHaveBeenCalledWith(
      expect.objectContaining({ message: expect.stringContaining(KEPT_FOLDER) }),
    )
    expect(deps.removeProjectReferences).not.toHaveBeenCalled()
  })

  // #634: a worktree whose project folder is gone is kept, and Remove project says where.
  it('says where a worktree a deletion kept because its project folder is gone is', async () => {
    const worktree = '/home/.openwaggle/worktrees/project/workspace-first'
    api.deleteSession.mockImplementationOnce(async (id: SessionId) => {
      projectIds = projectIds.filter((listed) => listed !== String(id))
      return { keptChatFolders: [], keptWorktrees: [{ sessionId: id, path: worktree }] }
    })
    const { deps, actions } = setup()
    actions.remove('/project')
    await vi.waitFor(() => expect(deps.removeProjectReferences).toHaveBeenCalledWith('/project'))

    expect(deps.showPersistentToast).toHaveBeenCalledWith(
      expect.objectContaining({
        message: `The worktree at ${worktree} was kept because its project folder no longer exists. Delete it yourself once you have checked it.`,
        action: expect.objectContaining({ label: 'Reveal in Finder' }),
      }),
    )
  })
})
