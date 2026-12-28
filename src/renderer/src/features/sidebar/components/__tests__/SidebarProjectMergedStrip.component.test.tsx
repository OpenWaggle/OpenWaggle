import { SessionId } from '@shared/types/brand'
import type { LinkedChangeRequestGlyph } from '@shared/types/linked-change-request'
import type { SessionSummary } from '@shared/types/session'
import { QueryClientProvider } from '@tanstack/react-query'
import { fromPartial } from '@total-typescript/shoehorn'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useChatStore } from '@/features/chat/state'
import { useSessionPopOutStore } from '@/features/session-pop-out/state'
import { useSessionStore } from '@/features/sessions/state'
import type { SessionChangeRequestRow } from '@/queries/linked-change-request-view'
import { createRendererQueryClient } from '@/queries/query-client'
import { useUIStore } from '@/shell/ui-store'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import { useAutoArchiveMergedSessions } from '../../hooks/useAutoArchiveMergedSessions'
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

function AutoArchiveHarness({
  sessions,
  activeSessionId = null,
  activeHiveRootId = null,
}: {
  readonly sessions: readonly SessionSummary[]
  readonly activeSessionId?: string | null
  readonly activeHiveRootId?: string | null
}) {
  useAutoArchiveMergedSessions({
    listedSessions: sessions,
    stateOf: () => 'idle',
    workerAttentionOf: () => NO_QUEEN_WORKER_ATTENTION,
    activeSessionId,
    activeHiveRootId,
  })
  return null
}

describe('SidebarProjectMergedStrip and useAutoArchiveMergedSessions', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    archiveSessionMock.mockResolvedValue(undefined)
    unarchiveSessionMock.mockResolvedValue(undefined)
    archiveWorkspaceOwnerMock.mockResolvedValue(undefined)
    usePinnedSessionsStore.setState({ pins: [], pinsLoaded: true, sortMode: 'manual' })
    useSessionPopOutStore.setState({ poppedOutSessionId: null, known: true })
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
      expect(useUIStore.getState().toastData?.message).toBe('Archived 1 merged session (1 failed)')
    })
    expect(useChatStore.getState().activeSessionId).toBeNull()
    expect(navigateMock).toHaveBeenCalledWith({ to: '/' })
    expect(useUIStore.getState().toastData?.persistent).toBeUndefined()

    useUIStore.getState().toastData?.action?.onClick?.()
    await waitFor(() => expect(unarchiveSessionMock).toHaveBeenCalledWith(S1))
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

  it('never runs auto-archive before pinsLoaded is true or pop-out state is known, and skips popped-out sessions', async () => {
    usePinnedSessionsStore.setState({ pins: [], pinsLoaded: false, sortMode: 'manual' })
    useSidebarViewStore.setState({
      rowDisplayPrefs: { ...DEFAULT_ROW_DISPLAY_PREFS, autoArchiveMerged: true },
    })

    const first = renderWithQueryClient(<AutoArchiveHarness sessions={[makeSession(S1)]} />)
    await Promise.resolve()
    expect(archiveSessionMock).not.toHaveBeenCalled()
    first.unmount()

    usePinnedSessionsStore.setState({ pins: [], pinsLoaded: true, sortMode: 'manual' })
    useSessionPopOutStore.setState({ poppedOutSessionId: null, known: false })
    const second = renderWithQueryClient(<AutoArchiveHarness sessions={[makeSession(S1)]} />)
    await Promise.resolve()
    expect(archiveSessionMock).not.toHaveBeenCalled()
    second.unmount()

    useSessionPopOutStore.setState({ poppedOutSessionId: S1, known: true })
    const third = renderWithQueryClient(<AutoArchiveHarness sessions={[makeSession(S1)]} />)
    await Promise.resolve()
    expect(archiveSessionMock).not.toHaveBeenCalled()
    third.unmount()

    // Unpinned popped-out Worker cached without lineage in `useChatStore` (`sessions` / `sessionById`)
    // still fails closed for any Queen with Workers.
    const QUEEN_ID = SessionId('queen-unpinned-popout')
    const UNPINNED_WORKER = SessionId('worker-popped-out-unlisted')
    const lineageStrippedWorker = makeSession(UNPINNED_WORKER)
    useSidebarChangeRequestStore.setState({
      rows: new Map([[QUEEN_ID, mergedRow(QUEEN_ID)]]),
      host: null,
      linked: null,
    })
    useChatStore.setState({
      sessions: [lineageStrippedWorker],
      sessionById: new Map([[UNPINNED_WORKER, fromPartial({ id: UNPINNED_WORKER })]]),
      activeSessionId: null,
    })
    useSessionStore.setState({
      sessions: [],
      hiveSessions: [],
      activeSessionTree: null,
      activeWorkspace: null,
    })
    useSessionPopOutStore.setState({ poppedOutSessionId: UNPINNED_WORKER, known: true })
    const queenSession = fromPartial<SessionSummary>({
      id: QUEEN_ID,
      title: 'Queen with popped-out unpinned worker',
      projectPath: '/repo',
      createdAt: 1,
      updatedAt: 2,
      lineage: fromPartial({ role: 'queen', directWorkerCount: 1, activeDirectWorkerCount: 0 }),
    })
    renderWithQueryClient(<AutoArchiveHarness sessions={[queenSession]} />)
    await Promise.resolve()
    expect(archiveSessionMock).not.toHaveBeenCalled()
  })

  it('auto-archives eligible sessions once pinsLoaded is true, skips the active Hive root, and does not retry', async () => {
    useSidebarViewStore.setState({
      rowDisplayPrefs: { ...DEFAULT_ROW_DISPLAY_PREFS, autoArchiveMerged: true },
    })

    const client = createRendererQueryClient()
    const { rerender } = render(
      <QueryClientProvider client={client}>
        <AutoArchiveHarness
          sessions={[makeSession(S1), makeSession(S2)]}
          activeSessionId="worker-active"
          activeHiveRootId={String(S1)}
        />
      </QueryClientProvider>,
    )

    await waitFor(() => {
      expect(archiveSessionMock).toHaveBeenCalledTimes(1)
      expect(archiveSessionMock).toHaveBeenCalledWith(S2)
    })
    await waitFor(() => {
      expect(useUIStore.getState().toastData?.message).toBe('Auto-archived 1 merged session')
    })

    rerender(
      <QueryClientProvider client={client}>
        <AutoArchiveHarness
          sessions={[makeSession(S1), makeSession(S2)]}
          activeSessionId="worker-active"
          activeHiveRootId={String(S1)}
        />
      </QueryClientProvider>,
    )
    await Promise.resolve()
    expect(archiveSessionMock).toHaveBeenCalledTimes(1)
  })
})
