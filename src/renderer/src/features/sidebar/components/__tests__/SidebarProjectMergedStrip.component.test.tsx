import { SessionId } from '@shared/types/brand'
import type { LinkedChangeRequestGlyph } from '@shared/types/linked-change-request'
import type { SessionSummary } from '@shared/types/session'
import { fromPartial } from '@total-typescript/shoehorn'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useChatStore } from '@/features/chat/state'
import { useSessionRemovalStore, useSessionStore } from '@/features/sessions/state'
import type { SessionChangeRequestRow } from '@/queries/linked-change-request-view'
import { useUIStore } from '@/shell/ui-store'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import { NO_QUEEN_WORKER_ATTENTION } from '../../lib/worker-attention'
import { usePinnedSessionsStore } from '../../state/pinned-sessions-store'
import { useSidebarChangeRequestStore } from '../../state/sidebar-change-request-store'
import { DEFAULT_ROW_DISPLAY_PREFS } from '../../state/sidebar-view-fields'
import { useSidebarViewStore } from '../../state/sidebar-view-store'
import { SidebarProjectMergedStrip } from '../SidebarProjectMergedStrip'

const { archiveSessionMock, unarchiveSessionMock, archiveWorkspaceOwnerMock, navigateMock } =
  vi.hoisted(() => ({
    archiveSessionMock: vi.fn(),
    unarchiveSessionMock: vi.fn(),
    archiveWorkspaceOwnerMock: vi.fn(),
    navigateMock: vi.fn(),
  }))

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => navigateMock,
}))

vi.mock('@/shell/workspace-panel-cleanup', () => ({
  archiveWorkspaceOwner: archiveWorkspaceOwnerMock,
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    archiveSession: archiveSessionMock,
    unarchiveSession: unarchiveSessionMock,
  }),
}))

const S1 = SessionId('merged-1')
const S2 = SessionId('merged-2')

function makeSession(id: SessionId) {
  return fromPartial<SessionSummary>({
    id,
    title: `Session ${String(id)}`,
    projectPath: '/repo',
    createdAt: 1,
    updatedAt: 2,
  })
}

function mergedRow(sessionId: SessionId) {
  const main = fromPartial<LinkedChangeRequestGlyph>({
    url: `https://github.com/o/r/pull/${String(sessionId)}`,
    number: 10,
    state: 'merged',
  })
  const row: SessionChangeRequestRow = {
    sessionId,
    main,
    count: 1,
    workingWhileChecksRun: false,
    requests: [main],
  }
  return row
}

describe('SidebarProjectMergedStrip', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    archiveSessionMock.mockResolvedValue(undefined)
    unarchiveSessionMock.mockResolvedValue(undefined)
    archiveWorkspaceOwnerMock.mockResolvedValue(undefined)
    usePinnedSessionsStore.setState({ pins: [], pinsLoaded: true, sortMode: 'manual' })
    useSidebarViewStore.setState({ rowDisplayPrefs: DEFAULT_ROW_DISPLAY_PREFS })
    useSidebarChangeRequestStore.setState({
      rows: new Map([
        [S1, mergedRow(S1)],
        [S2, mergedRow(S2)],
      ]),
      host: null,
      linked: null,
    })
    useChatStore.setState({ activeSessionId: S1, loadSessions: vi.fn(async () => undefined) })
    useSessionStore.setState({ loadSessions: vi.fn(async () => undefined) })
    useUIStore.setState({ toastData: null, toastMessage: null })
  })

  it('archives eligible merged sessions with partial-failure resilience, leaves active session, and offers Undo', async () => {
    archiveSessionMock.mockImplementation(async (id: SessionId) => {
      if (id === S2) throw new Error('busy')
    })

    renderWithQueryClient(
      <SidebarProjectMergedStrip
        sessions={[makeSession(S1), makeSession(S2)]}
        activeSessionId={String(S1)}
        stateOf={() => 'idle'}
        workerAttentionOf={() => NO_QUEEN_WORKER_ATTENTION}
      />,
    )

    expect(screen.getByText('2 merged change requests ready to archive')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Archive' }))

    await waitFor(() => {
      expect(useUIStore.getState().toastData?.message).toBe(
        'Archived 1 merged session (1 failed: busy)',
      )
    })
    expect(useChatStore.getState().activeSessionId).toBeNull()
    expect(navigateMock).toHaveBeenCalledWith({ to: '/' })
    expect(useUIStore.getState().toastData?.persistent).toBeUndefined()

    useUIStore.getState().toastData?.action?.onClick?.()
    await waitFor(() => expect(unarchiveSessionMock).toHaveBeenCalledWith(S1))
  })

  it('hides the rows and leaves the open one at the click, and brings back what the Host refused', async () => {
    let refuse = (_error: Error) => {}
    archiveSessionMock.mockImplementation(
      () =>
        new Promise((_resolve, reject) => {
          refuse = reject
        }),
    )
    useSidebarChangeRequestStore.setState({ rows: new Map([[S1, mergedRow(S1)]]) })
    const refreshCatalogSessions = vi.fn(async () => undefined)
    useSessionStore.setState({ refreshCatalogSessions })
    renderWithQueryClient(
      <SidebarProjectMergedStrip
        sessions={[makeSession(S1)]}
        activeSessionId={String(S1)}
        stateOf={() => 'idle'}
        workerAttentionOf={() => NO_QUEEN_WORKER_ATTENTION}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Archive' }))

    expect(useSessionRemovalStore.getState().archives.has(String(S1))).toBe(true)
    expect(useChatStore.getState().activeSessionId).toBeNull()

    refuse(new Error('busy'))
    await waitFor(() =>
      expect(useSessionRemovalStore.getState().archives.has(String(S1))).toBe(false),
    )
    expect(refreshCatalogSessions).toHaveBeenCalledWith([S1])
    expect(useUIStore.getState().toastMessage).toBe('Failed to archive merged sessions: busy')
  })

  it('never renders the cleanup banner before pinsLoaded is true', () => {
    usePinnedSessionsStore.setState({ pins: [], pinsLoaded: false, sortMode: 'manual' })

    renderWithQueryClient(
      <SidebarProjectMergedStrip
        sessions={[makeSession(S1)]}
        activeSessionId={null}
        stateOf={() => 'idle'}
        workerAttentionOf={() => NO_QUEEN_WORKER_ATTENTION}
      />,
    )

    expect(screen.queryByRole('button', { name: 'Archive' })).toBeNull()
  })

  it('keeps Host-committed sessions in succeededIds even if workspace cleanup fails, departs an unpinned active Worker via activeSessionTree, and stays on a Sidebar page', async () => {
    const WORKER_ID = SessionId('worker-1')
    archiveWorkspaceOwnerMock.mockRejectedValueOnce(new Error('panel cleanup failed'))
    // Catalog (`chat.sessions` and `sessionStore.sessions`) omits unpinned Workers; only
    // `activeSessionTree.session` carries the Worker's lineage.
    useChatStore.setState({
      activeSessionId: WORKER_ID,
      sessions: [],
      loadSessions: vi.fn(async () => undefined),
    })
    useSessionStore.setState({
      sessions: [],
      activeSessionTree: fromPartial({
        session: fromPartial<SessionSummary>({
          id: WORKER_ID,
          title: 'Active unpinned worker',
          projectPath: '/repo',
          lineage: fromPartial({ role: 'worker', hiveRootSessionId: S1 }),
        }),
      }),
      loadSessions: vi.fn(async () => undefined),
    })

    renderWithQueryClient(
      <SidebarProjectMergedStrip
        sessions={[makeSession(S1), makeSession(S2)]}
        activeSessionId={null}
        isOnSidebarPage={() => true}
        stateOf={() => 'idle'}
        workerAttentionOf={() => NO_QUEEN_WORKER_ATTENTION}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Archive' }))

    await waitFor(() => {
      expect(useUIStore.getState().toastData?.message).toBe('Archived 2 merged sessions')
    })
    expect(useChatStore.getState().activeSessionId).toBeNull()
    expect(navigateMock).not.toHaveBeenCalled()
  })
})
