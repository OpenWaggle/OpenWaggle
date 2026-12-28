import { SessionId, SupportedModelId } from '@shared/types/brand'
import type { SessionSummary } from '@shared/types/session'
import { QueryClient } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  useSessionRemovalStore,
  useSessionStore,
  withoutRemovedSessions,
} from '@/features/sessions/state'
import { createSidebarSessionActions } from '../sidebar-session-actions'

const mocks = vi.hoisted(() => ({
  archiveSession: vi.fn(),
  listSessionsByIds: vi.fn(),
  archiveWorkspaceOwner: vi.fn(),
  deleteWorkspaceOwner: vi.fn(),
  clearDrafts: vi.fn(),
}))
vi.mock('@/shared/lib/ipc', () => ({ api: mocks }))
vi.mock('@/shell/workspace-panel-cleanup', () => ({
  archiveWorkspaceOwner: mocks.archiveWorkspaceOwner,
  deleteWorkspaceOwner: mocks.deleteWorkspaceOwner,
}))
vi.mock('../sidebar-action-utils', async (original) => ({
  ...(await original<typeof import('../sidebar-action-utils')>()),
  clearComposerDraftForSession: mocks.clearDrafts,
}))

const [A, B, C, WORKER] = [SessionId('a'), SessionId('b'), SessionId('c'), SessionId('worker-of-b')]

function summary(id: SessionId, overrides: Partial<SessionSummary> = {}) {
  return {
    id,
    title: String(id),
    projectPath: '/project',
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  } satisfies SessionSummary
}

const CATALOG: readonly SessionSummary[] = [
  summary(A),
  summary(B),
  summary(C),
  summary(WORKER, {
    lineage: {
      role: 'worker',
      parentSessionId: B,
      hiveRootSessionId: B,
      directWorkerCount: 0,
      activeDirectWorkerCount: 0,
    },
  }),
]

/** The rows the sidebar may draw, read the way it reads them. */
function listed() {
  return withoutRemovedSessions(
    useSessionStore.getState().sessions,
    useSessionRemovalStore.getState().removals,
  ).map((session) => String(session.id))
}

/** A sidebar with B open whose Host call and list reload answer when the test says so. */
function openOnB(
  place: { readonly rows?: readonly SessionId[]; readonly onSidebarPage?: boolean } = {},
) {
  const rows = place.rows ?? [A, B, C]
  const host = Promise.withResolvers<void>()
  const reload = Promise.withResolvers<void>()
  let active: SessionId | null = B
  const showToast = vi.fn()
  const navigate = vi.fn()
  mocks.archiveSession.mockImplementation(() => host.promise)
  const actions = createSidebarSessionActions({
    activeSessionId: B,
    removalNavigation: {
      getActiveSessionId: () => active,
      // As the sidebar answers: the section that shows the Session, and none for a hidden Worker.
      getVisibleSessionIds: (id) => (rows.includes(id) ? rows : []),
      isSessionListed: (id) => listed().includes(String(id)),
      selectSession: (id) => {
        active = id
      },
      clearActiveSession: () => {
        active = null
      },
      isOnSidebarPage: () => place.onSidebarPage ?? false,
    },
    matchingActiveSessionTree: null,
    matchingActiveWorkspace: null,
    navigate,
    projectPath: '/project',
    queryClient: new QueryClient(),
    selectedModel: SupportedModelId('openai/gpt-5'),
    showToast,
    showPersistentToast: vi.fn(),
    showActionToast: vi.fn(),
    clearTransientDraftContext: vi.fn(),
    deleteSession: async () => {
      await host.promise
      return { keptChatFolders: [] }
    },
    loadChatSessions: async () => {},
    loadSessionTrees: () => reload.promise,
    refreshSessionWorkspace: async () => {},
    togglePin: vi.fn(),
  })
  return {
    actions,
    host,
    reload,
    showToast,
    navigate,
    active: () => active,
    open: (id: SessionId) => {
      active = id
    },
  }
}

beforeEach(() => {
  mocks.archiveSession.mockReset()
  mocks.listSessionsByIds.mockReset().mockResolvedValue([])
  mocks.archiveWorkspaceOwner.mockReset().mockResolvedValue(undefined)
  mocks.deleteWorkspaceOwner.mockReset().mockResolvedValue(undefined)
  mocks.clearDrafts.mockReset()
  useSessionRemovalStore.setState({ removals: new Map() })
  useSessionStore.setState({ sessions: CATALOG, archivedSessions: [] })
})

describe.each(['archive', 'delete'] as const)('%s before the Host answers', (action) => {
  it('takes the row and its Workers away and opens the neighbour at the click', () => {
    const { actions, active } = openOnB()

    actions[action](B)

    expect(listed()).toEqual(['a', 'c'])
    expect(active()).toBe(C)
    expect(mocks.clearDrafts).not.toHaveBeenCalled()
  })

  it("leaves an open Worker of the removed Session for the Session's neighbour", () => {
    const { actions, active, open } = openOnB()
    open(WORKER)

    actions[action](B)

    expect(active()).toBe(C)
    expect(useSessionRemovalStore.getState().removals.has(String(WORKER))).toBe(true)
  })

  it('takes a reader on an open Worker home when the removed Session has no neighbour', () => {
    const { actions, active, open, navigate } = openOnB({ rows: [B] })
    open(WORKER)

    actions[action](B)

    expect(active()).toBeNull()
    expect(navigate).toHaveBeenCalledWith({ to: '/' })
  })

  it('forgets an open Worker without leaving the Sidebar page the reader is on', () => {
    const { actions, active, open, navigate } = openOnB({ onSidebarPage: true })
    open(WORKER)

    actions[action](B)

    expect(active()).toBeNull()
    expect(navigate).not.toHaveBeenCalled()
  })

  it('keeps the row away when the catalog is read again meanwhile', () => {
    const { actions } = openOnB()

    actions[action](B)
    useSessionStore.setState({ sessions: [...CATALOG] })

    expect(listed()).toEqual(['a', 'c'])
  })

  it('stops hiding the Session only once the lists no longer hold it', async () => {
    const { actions, host, reload } = openOnB()

    actions[action](B)
    host.resolve()
    reload.resolve()

    await vi.waitFor(() => expect(useSessionRemovalStore.getState().removals.size).toBe(0))
    expect(mocks.listSessionsByIds).toHaveBeenCalledWith([B, WORKER])
    expect(listed()).toEqual(['a', 'c'])
  })

  it('does not show the row again when a newer read of the Session supersedes its own', async () => {
    const { actions, host, reload } = openOnB()
    const superseding = Promise.withResolvers<never[]>()

    actions[action](B)
    mocks.listSessionsByIds.mockImplementationOnce(async () => {
      // The Host's own event starts a newer read of the same Session, still in flight.
      void useSessionStore.getState().refreshCatalogSessions([B, WORKER])
      return []
    })
    mocks.listSessionsByIds.mockImplementation(() => superseding.promise)
    host.resolve()
    reload.resolve()

    await vi.waitFor(() => expect(useSessionRemovalStore.getState().removals.size).toBe(0))
    expect(listed()).toEqual(['a', 'c'])
    superseding.resolve([])
  })

  it('brings the row back with a toast when the Host refuses, and leaves the reader alone', async () => {
    const { actions, host, reload, showToast, active, open } = openOnB()
    // One Worker was archived before the Host refused the rest.
    mocks.listSessionsByIds.mockResolvedValue([
      ...CATALOG.filter((session) => session.id === B),
      { ...CATALOG[3], archived: true },
    ])

    actions[action](B)
    open(A)
    host.reject(new Error('The Host refused.'))

    await vi.waitFor(() =>
      expect(showToast).toHaveBeenCalledWith(`Failed to ${action} session: The Host refused.`),
    )
    // Hidden until the lists show what the Host kept: part of a Hive's removal may have committed.
    expect(listed()).toEqual(['a', 'c'])
    reload.resolve()
    await vi.waitFor(() => expect(listed().toSorted()).toEqual(['a', 'b', 'c']))
    expect(active()).toBe(A)
    expect(mocks.clearDrafts).not.toHaveBeenCalled()
  })
})

it('lands on a row that is not being removed when several are removed in a row', () => {
  const { actions, active } = openOnB()

  actions.archive(C)
  actions.archive(B)

  expect(active()).toBe(A)
  expect(listed()).toEqual(['a'])
})
