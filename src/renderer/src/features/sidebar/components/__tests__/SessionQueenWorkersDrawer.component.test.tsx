import { SessionId } from '@shared/types/brand'
import { fromPartial } from '@total-typescript/shoehorn'
import { act, fireEvent, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useChatStore } from '@/features/chat/state'
import { beginSessionRemoval, useSessionStatusStore } from '@/features/sessions/state'
import type { HiveSession } from '@/queries/session-hive-contract'
import { navigationKeepsRequestedPanel } from '@/shared/lib/session-switch-panel'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import { SessionQueenWorkersDrawer } from '../SessionQueenWorkersDrawer'

const {
  navigateMock,
  listHiveTreeMock,
  showWholeHiveMock,
  hasActiveWorkspaceRightPanelMock,
  closeWorkspaceRightPanelMock,
} = vi.hoisted(() => ({
  navigateMock: vi.fn(),
  listHiveTreeMock: vi.fn(),
  showWholeHiveMock: vi.fn(),
  hasActiveWorkspaceRightPanelMock: vi.fn(() => false),
  closeWorkspaceRightPanelMock: vi.fn(),
}))

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => navigateMock,
}))

vi.mock('@/features/hive-panel', () => ({
  showWholeHive: showWholeHiveMock,
}))

vi.mock('@/shell/workspace-panel-actions', () => ({
  hasActiveWorkspaceRightPanel: hasActiveWorkspaceRightPanelMock,
  closeWorkspaceRightPanel: closeWorkspaceRightPanelMock,
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    listHiveTreeSessionCatalogPage: listHiveTreeMock,
  }),
}))

const QUEEN_ID = SessionId('queen-1')
const WORKER_APPROVAL = SessionId('worker-approval')
const WORKER_RUNNING = SessionId('worker-running')
const WORKER_DONE = SessionId('worker-done')
const WORKER_ARCHIVED = SessionId('worker-archived')

function member(id: SessionId, title: string, extra: Partial<HiveSession> = {}) {
  return fromPartial<HiveSession>({
    id,
    title,
    projectPath: '/repo',
    createdAt: 1,
    archived: false,
    ...extra,
  })
}

describe('SessionQueenWorkersDrawer', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useSessionStatusStore.setState({
      statuses: new Map(),
      completedAt: new Map(),
      runStartedAt: new Map(),
      lastTurnDurationMs: new Map(),
      statusUpdatedAt: new Map(),
      lastVisitedAt: new Map(),
      phases: new Map(),
    })
    useChatStore.setState({ activeSessionId: null })
    hasActiveWorkspaceRightPanelMock.mockReturnValue(false)
  })

  it('lists only Needs-you and Running Workers, hiding completed and archived Workers', async () => {
    useSessionStatusStore.setState({
      statuses: new Map([
        [WORKER_APPROVAL, 'awaiting-input'],
        [WORKER_RUNNING, 'working'],
      ]),
      phases: new Map([[WORKER_RUNNING, 'Testing']]),
    })
    listHiveTreeMock.mockResolvedValue({
      root: member(QUEEN_ID, 'Queen'),
      members: [
        member(WORKER_APPROVAL, 'Needs approval worker', {
          pendingInteractionAt: 10,
          pendingInteractionKind: 'approval',
        }),
        member(WORKER_RUNNING, 'Active test worker'),
        member(WORKER_DONE, 'Completed historical worker', {
          latestRun: fromPartial({ status: 'completed', updatedAt: 5 }),
        }),
        member(WORKER_ARCHIVED, 'Archived worker', { archived: true }),
      ],
      needsYouCount: 1,
    })

    const onSelect = vi.fn()
    renderWithQueryClient(
      <SessionQueenWorkersDrawer queenId={QUEEN_ID} totalWorkers={4} onSelectSession={onSelect} />,
    )

    expect(await screen.findByText('Needs approval worker')).toBeInTheDocument()
    expect(screen.getByText('Needs approval')).toBeInTheDocument()
    expect(screen.getByText('Active test worker')).toBeInTheDocument()
    expect(screen.getByText('Testing')).toBeInTheDocument()
    expect(screen.queryByText('Completed historical worker')).toBeNull()
    expect(screen.queryByText('Archived worker')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: /Open Hive panel \(4 total\)/ }))
    expect(showWholeHiveMock).toHaveBeenCalledTimes(1)
    expect(useChatStore.getState().activeSessionId).toBe(QUEEN_ID)
    expect(navigateMock).toHaveBeenCalledWith(
      expect.objectContaining({
        to: '/sessions/$sessionId',
        params: { sessionId: 'queen-1' },
      }),
    )
  })

  it('drops a Worker at the click that archives it, and shows it again when that ends', async () => {
    useSessionStatusStore.setState({ statuses: new Map([[WORKER_RUNNING, 'working']]) })
    listHiveTreeMock.mockResolvedValue({
      root: member(QUEEN_ID, 'Queen'),
      members: [member(WORKER_RUNNING, 'Active test worker')],
      needsYouCount: 0,
    })
    renderWithQueryClient(
      <SessionQueenWorkersDrawer queenId={QUEEN_ID} totalWorkers={1} onSelectSession={vi.fn()} />,
    )
    expect(await screen.findByText('Active test worker')).toBeInTheDocument()

    let end = () => {}
    act(() => {
      end = beginSessionRemoval([WORKER_RUNNING], 'archive')
    })
    expect(screen.queryByText('Active test worker')).toBeNull()
    expect(screen.getByRole('button', { name: /Open Hive panel \(0 total\)/ })).toBeInTheDocument()

    act(() => end())
    expect(screen.getByText('Active test worker')).toBeInTheDocument()
  })

  it('prefers live terminal status over stale active latestRun and treats stopping fallback as running', async () => {
    const WORKER_STALE = SessionId('worker-stale')
    const WORKER_STOPPING = SessionId('worker-stopping')
    useSessionStatusStore.setState({
      statuses: new Map([[WORKER_STALE, 'completed']]),
    })
    listHiveTreeMock.mockResolvedValue({
      root: member(QUEEN_ID, 'Queen'),
      members: [
        member(WORKER_STALE, 'Recently finished worker', {
          latestRun: fromPartial({ status: 'active' }),
        }),
        member(WORKER_STOPPING, 'Stopping worker', {
          latestRun: fromPartial({ status: 'stopping' }),
        }),
      ],
      needsYouCount: 0,
    })

    hasActiveWorkspaceRightPanelMock.mockReturnValue(true)
    interface PanelSearch {
      readonly diff?: string
      readonly panel?: string
    }
    let keptPanel = false
    let resolvedSearch: PanelSearch | undefined
    navigateMock.mockImplementation(
      (opts: { readonly search?: (prev: PanelSearch) => PanelSearch }) => {
        keptPanel = navigationKeepsRequestedPanel()
        resolvedSearch = opts.search?.({ diff: 'working', panel: 'diff' })
      },
    )

    renderWithQueryClient(
      <SessionQueenWorkersDrawer queenId={QUEEN_ID} totalWorkers={1} onSelectSession={vi.fn()} />,
    )

    expect(await screen.findByText('Stopping worker')).toBeInTheDocument()
    expect(screen.queryByText('Recently finished worker')).toBeNull()

    // `members.length` (2) exceeds `totalWorkers` (1) for nested Hives, so footer reports 2 total.
    fireEvent.click(screen.getByRole('button', { name: /Open Hive panel \(2 total\)/ }))
    expect(closeWorkspaceRightPanelMock).toHaveBeenCalledWith(String(QUEEN_ID))
    expect(keptPanel).toBe(true)
    expect(resolvedSearch).toMatchObject({ diff: undefined, panel: 'hive' })
  })

  it('shows an error message instead of empty state when the Hive query fails', async () => {
    listHiveTreeMock.mockRejectedValue(new Error('host unavailable'))

    renderWithQueryClient(
      <SessionQueenWorkersDrawer queenId={QUEEN_ID} totalWorkers={2} onSelectSession={vi.fn()} />,
    )

    expect(await screen.findByText('Could not load Workers')).toBeInTheDocument()
  })
})
