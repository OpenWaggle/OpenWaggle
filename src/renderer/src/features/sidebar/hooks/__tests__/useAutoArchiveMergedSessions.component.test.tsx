import { SessionId } from '@shared/types/brand'
import type { LinkedChangeRequestGlyph } from '@shared/types/linked-change-request'
import type { SessionSummary } from '@shared/types/session'
import { QueryClientProvider } from '@tanstack/react-query'
import { fromPartial } from '@total-typescript/shoehorn'
import { render, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useChatStore } from '@/features/chat/state'
import { useSessionPopOutStore } from '@/features/session-pop-out/state'
import { useSessionStore } from '@/features/sessions/state'
import type { SessionChangeRequestRow } from '@/queries/linked-change-request-view'
import { createRendererQueryClient } from '@/queries/query-client'
import { useUIStore } from '@/shell/ui-store'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import { NO_QUEEN_WORKER_ATTENTION } from '../../lib/worker-attention'
import { usePinnedSessionsStore } from '../../state/pinned-sessions-store'
import { useSidebarChangeRequestStore } from '../../state/sidebar-change-request-store'
import { DEFAULT_ROW_DISPLAY_PREFS } from '../../state/sidebar-view-fields'
import { useSidebarViewStore } from '../../state/sidebar-view-store'
import { useAutoArchiveMergedSessions } from '../useAutoArchiveMergedSessions'

const { archiveSessionMock, unarchiveSessionMock } = vi.hoisted(() => ({
  archiveSessionMock: vi.fn(),
  unarchiveSessionMock: vi.fn(),
}))

vi.mock('@/shell/workspace-panel-cleanup', () => ({
  archiveWorkspaceOwner: vi.fn(async () => undefined),
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    archiveSession: archiveSessionMock,
    unarchiveSession: unarchiveSessionMock,
  }),
}))

const S1 = SessionId('merged-1')
const S2 = SessionId('merged-2')
const QUEEN_ID = SessionId('queen-unpinned-popout')
const UNPINNED_WORKER = SessionId('worker-popped-out-unlisted')

function makeSession(id: SessionId) {
  return fromPartial<SessionSummary>({
    id,
    title: `Session ${String(id)}`,
    projectPath: '/repo',
    createdAt: 1,
    updatedAt: 2,
  })
}

function makeQueenSession(id: SessionId) {
  return fromPartial<SessionSummary>({
    id,
    title: 'Queen with workers',
    projectPath: '/repo',
    createdAt: 1,
    updatedAt: 2,
    lineage: fromPartial({ role: 'queen', directWorkerCount: 1, activeDirectWorkerCount: 0 }),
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

describe('useAutoArchiveMergedSessions', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    archiveSessionMock.mockResolvedValue(undefined)
    unarchiveSessionMock.mockResolvedValue(undefined)
    usePinnedSessionsStore.setState({ pins: [], pinsLoaded: true, sortMode: 'manual' })
    useSessionPopOutStore.setState({ poppedOutSessionId: null, known: true })
    useSidebarViewStore.setState({
      rowDisplayPrefs: { ...DEFAULT_ROW_DISPLAY_PREFS, autoArchiveMerged: true },
    })
    useSidebarChangeRequestStore.setState({
      rows: new Map([
        [S1, mergedRow(S1)],
        [S2, mergedRow(S2)],
        [QUEEN_ID, mergedRow(QUEEN_ID)],
      ]),
      host: null,
      linked: null,
    })
    useChatStore.setState({
      sessions: [],
      sessionById: new Map(),
      activeSessionId: null,
      loadSessions: vi.fn(async () => undefined),
    })
    useSessionStore.setState({
      sessions: [],
      hiveSessions: [],
      activeSessionTree: null,
      activeWorkspace: null,
      loadSessions: vi.fn(async () => undefined),
    })
    useUIStore.setState({ toastData: null, toastMessage: null })
  })

  it('waits until pinsLoaded and pop-out state are known, and skips popped-out sessions', async () => {
    usePinnedSessionsStore.setState({ pins: [], pinsLoaded: false, sortMode: 'manual' })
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
    renderWithQueryClient(<AutoArchiveHarness sessions={[makeSession(S1)]} />)
    await Promise.resolve()
    expect(archiveSessionMock).not.toHaveBeenCalled()
  })

  it('fails closed for Queens when a popped-out or active unpinned Worker is lineage-stripped in chat store', async () => {
    const queenSession = makeQueenSession(QUEEN_ID)
    const lineageStrippedWorker = makeSession(UNPINNED_WORKER)

    useChatStore.setState({
      sessions: [lineageStrippedWorker],
      sessionById: new Map([[UNPINNED_WORKER, fromPartial({ id: UNPINNED_WORKER })]]),
      activeSessionId: null,
    })
    useSessionPopOutStore.setState({ poppedOutSessionId: UNPINNED_WORKER, known: true })
    const poppedRun = renderWithQueryClient(<AutoArchiveHarness sessions={[queenSession]} />)
    await Promise.resolve()
    expect(archiveSessionMock).not.toHaveBeenCalled()
    poppedRun.unmount()

    useSessionPopOutStore.setState({ poppedOutSessionId: null, known: true })
    renderWithQueryClient(
      <AutoArchiveHarness
        sessions={[queenSession]}
        activeSessionId={String(UNPINNED_WORKER)}
        activeHiveRootId={null}
      />,
    )
    await Promise.resolve()
    expect(archiveSessionMock).not.toHaveBeenCalled()
  })

  it('derives the Queen root from hiveSessions when activeHiveRootId is null for an active unpinned Worker', async () => {
    const queenSession = makeQueenSession(QUEEN_ID)
    useSessionStore.setState({
      sessions: [],
      hiveSessions: [
        fromPartial<SessionSummary>({
          id: UNPINNED_WORKER,
          title: 'Active unpinned worker in hiveSessions',
          projectPath: '/repo',
          lineage: fromPartial({ role: 'worker', hiveRootSessionId: QUEEN_ID }),
        }),
      ],
      activeSessionTree: null,
      activeWorkspace: null,
    })

    renderWithQueryClient(
      <AutoArchiveHarness
        sessions={[queenSession]}
        activeSessionId={String(UNPINNED_WORKER)}
        activeHiveRootId={null}
      />,
    )
    await Promise.resolve()
    expect(archiveSessionMock).not.toHaveBeenCalled()
  })

  it('auto-archives eligible sessions once hydrated, skips the active Hive root, and does not retry', async () => {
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
