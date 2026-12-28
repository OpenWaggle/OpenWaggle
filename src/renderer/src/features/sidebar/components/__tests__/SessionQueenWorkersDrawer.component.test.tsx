import { SessionId } from '@shared/types/brand'
import { fromPartial } from '@total-typescript/shoehorn'
import { fireEvent, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useChatStore } from '@/features/chat/state'
import { useSessionStatusStore } from '@/features/sessions/state'
import type { HiveSession } from '@/queries/session-hive-contract'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import { SessionQueenWorkersDrawer } from '../SessionQueenWorkersDrawer'

const { navigateMock, listHiveTreeMock, showWholeHiveMock } = vi.hoisted(() => ({
  navigateMock: vi.fn(),
  listHiveTreeMock: vi.fn(),
  showWholeHiveMock: vi.fn(),
}))

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => navigateMock,
}))

vi.mock('@/features/hive-panel', () => ({
  showWholeHive: showWholeHiveMock,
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
    updatedAt: 2,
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

  it('shows an error message instead of empty state when the Hive query fails', async () => {
    listHiveTreeMock.mockRejectedValue(new Error('host unavailable'))

    renderWithQueryClient(
      <SessionQueenWorkersDrawer queenId={QUEEN_ID} totalWorkers={2} onSelectSession={vi.fn()} />,
    )

    expect(await screen.findByText('Could not load Workers')).toBeInTheDocument()
  })
})
