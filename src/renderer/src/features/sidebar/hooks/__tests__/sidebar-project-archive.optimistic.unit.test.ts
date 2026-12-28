import { SessionId } from '@shared/types/brand'
import type { SessionSummary } from '@shared/types/session'
import { QueryClient } from '@tanstack/react-query'
import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  useSessionRemovalStore,
  useSessionStore,
  withoutRemovedSessions,
} from '@/features/sessions/state'
import {
  createSidebarProjectActions,
  type SidebarProjectActionDeps,
} from '../sidebar-project-actions'

const mocks = vi.hoisted(() => ({
  archiveSession: vi.fn(),
  listSessionsByIds: vi.fn(),
  querySessionControl: vi.fn(),
  showConfirm: vi.fn(),
  archiveWorkspaceOwner: vi.fn(),
  clearDrafts: vi.fn(),
}))
vi.mock('@/shared/lib/ipc', () => ({ api: mocks }))
vi.mock('@/shell/workspace-panel-cleanup', () => ({
  archiveWorkspaceOwner: mocks.archiveWorkspaceOwner,
}))
vi.mock('../sidebar-action-utils', async (original) => ({
  ...(await original<typeof import('../sidebar-action-utils')>()),
  clearComposerDraftForSession: mocks.clearDrafts,
}))

const PROJECT = '/repo/project'
const [A, B, OTHER, WORKER] = [
  SessionId('a'),
  SessionId('b'),
  SessionId('other'),
  SessionId('worker-of-a'),
]

/** What the Host holds archived; the summaries it answers follow it. */
const archivedOnHost = new Set<string>()

function summary(id: SessionId, overrides: Partial<SessionSummary> = {}) {
  return {
    id,
    title: String(id),
    projectPath: PROJECT,
    createdAt: 1,
    updatedAt: 1,
    archived: archivedOnHost.has(String(id)),
    ...overrides,
  } satisfies SessionSummary
}

const workerOfA = () =>
  summary(WORKER, {
    lineage: {
      role: 'worker',
      parentSessionId: A,
      hiveRootSessionId: A,
      directWorkerCount: 0,
      activeDirectWorkerCount: 0,
    },
  })

function catalog() {
  return [summary(A), summary(B), summary(OTHER, { projectPath: '/elsewhere' }), workerOfA()]
}

/** The rows the sidebar may draw, read the way it reads them. */
function listed() {
  return withoutRemovedSessions(
    useSessionStore.getState().sessions,
    useSessionRemovalStore.getState().removals,
  )
    .filter((session) => session.archived !== true)
    .map((session) => String(session.id))
}

/**
 * A project of A and B, with A open unless `place` says otherwise, whose Host answers each archive
 * when the test says so.
 */
function archiveProject(
  place: { readonly active?: string; readonly onSidebarPage?: boolean } = {},
) {
  const answers = new Map([
    [String(A), Promise.withResolvers<void>()],
    [String(B), Promise.withResolvers<void>()],
  ])
  mocks.archiveSession.mockImplementation(async (id: SessionId) => {
    await answers.get(String(id))?.promise
    archivedOnHost.add(String(id))
    if (id === A) archivedOnHost.add(String(WORKER))
  })
  let active: string | null = place.active ?? String(A)
  const deps = fromPartial<SidebarProjectActionDeps>({
    displayProjectName: () => 'Project',
    loadChatSessions: vi.fn(async () => undefined),
    loadSessionTrees: vi.fn(async () => undefined),
    navigate: vi.fn(),
    queryClient: new QueryClient(),
    showToast: vi.fn(),
    clearTransientDraftContext: vi.fn(),
    getActiveSessionId: () => active,
    clearActiveSession: () => {
      active = null
    },
    isOnSidebarPage: () => place.onSidebarPage ?? false,
  })
  createSidebarProjectActions(deps).archiveSessions(PROJECT, [])
  return { deps, answers, active: () => active }
}

beforeEach(() => {
  archivedOnHost.clear()
  for (const mock of Object.values(mocks)) mock.mockReset()
  mocks.showConfirm.mockResolvedValue(true)
  mocks.archiveWorkspaceOwner.mockResolvedValue(undefined)
  mocks.querySessionControl.mockImplementation(
    async (request: { query: { archived?: boolean } }) => ({
      contractVersion: 2,
      requestId: 'project-archive',
      outcome: {
        operation: 'list',
        sessions: request.query.archived ? [] : [A, B].map((id) => ({ sessionId: id })),
      },
    }),
  )
  mocks.listSessionsByIds.mockImplementation(async (ids: readonly SessionId[]) =>
    ids.map((id) => (id === WORKER ? workerOfA() : summary(id))),
  )
  useSessionRemovalStore.setState({ removals: new Map(), archives: new Map() })
  useSessionStore.setState({ sessions: catalog(), archivedSessions: [] })
})

describe('archiving every Session of a project', () => {
  it('takes every row away and the reader home at the confirmation, before the Host answers', async () => {
    const { deps, active } = archiveProject()

    await vi.waitFor(() => expect(mocks.archiveSession).toHaveBeenCalledTimes(2))

    expect(listed()).toEqual(['other'])
    expect(active()).toBeNull()
    expect(deps.navigate).toHaveBeenCalledWith({ to: '/' })
    // Drafts and panels go only once the Host archived the Session.
    expect(mocks.clearDrafts).not.toHaveBeenCalled()
    expect(mocks.archiveWorkspaceOwner).not.toHaveBeenCalled()
  })

  it('keeps the rows away when the catalog is read again before the Host answers', async () => {
    archiveProject()
    await vi.waitFor(() => expect(mocks.archiveSession).toHaveBeenCalledTimes(2))

    useSessionStore.setState({ sessions: catalog() })

    expect(listed()).toEqual(['other'])
  })

  it('ends with what the Host archived, and cleans up only then', async () => {
    const { deps, answers } = archiveProject()
    await vi.waitFor(() => expect(mocks.archiveSession).toHaveBeenCalledTimes(2))

    for (const answer of answers.values()) answer.resolve()

    await vi.waitFor(() => expect(useSessionRemovalStore.getState().removals.size).toBe(0))
    expect(listed()).toEqual(['other'])
    expect(mocks.clearDrafts.mock.calls).toEqual([[A], [B]])
    expect(deps.showToast).not.toHaveBeenCalled()
  })

  it('brings back only the Session the Host refused, says why, and leaves the reader home', async () => {
    const { deps, answers } = archiveProject()
    await vi.waitFor(() => expect(mocks.archiveSession).toHaveBeenCalledTimes(2))

    answers.get(String(A))?.resolve()
    answers.get(String(B))?.reject(new Error('Session is busy'))

    await vi.waitFor(() => expect(useSessionRemovalStore.getState().removals.size).toBe(0))
    expect(listed().toSorted()).toEqual(['b', 'other'])
    expect(deps.showToast).toHaveBeenCalledWith(
      'Failed to archive 1 of 2 sessions: Session is busy',
    )
    expect(mocks.clearDrafts.mock.calls).toEqual([[A]])
    expect(deps.navigate).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['forgets the Session but stays on the Sidebar page the reader is on', String(A), true, true],
    ['leaves a reader elsewhere where they are', String(OTHER), false, false],
  ])('%s', async (_case, open, onSidebarPage, forgets) => {
    const { deps, active, answers } = archiveProject({ active: open, onSidebarPage })

    await vi.waitFor(() => expect(mocks.archiveSession).toHaveBeenCalledTimes(2))
    for (const answer of answers.values()) answer.resolve()
    await vi.waitFor(() => expect(useSessionRemovalStore.getState().removals.size).toBe(0))

    expect(active()).toBe(forgets ? null : open)
    expect(deps.navigate).not.toHaveBeenCalled()
    expect(deps.showToast).not.toHaveBeenCalled()
  })
})
