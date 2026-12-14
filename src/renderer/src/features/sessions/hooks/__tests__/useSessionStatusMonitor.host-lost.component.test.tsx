import { SessionId } from '@shared/types/brand'
import type { IpcEventChannelMap } from '@shared/types/ipc-events'
import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useHostLostRunStore } from '@/features/sessions/state/host-lost-run-store'
import { useSessionStatusStore } from '@/features/sessions/state/session-status-store'
import { useSessionStore } from '@/features/sessions/state/session-store'
import { useSessionStatusMonitor } from '../useSessionStatusMonitor'

type RunCompletedHandler = (payload: IpcEventChannelMap['agent:run-completed']['payload']) => void
type AgentPhaseHandler = (payload: IpcEventChannelMap['agent:phase']['payload']) => void

const monitorMocks = vi.hoisted(() => {
  const handlers: { completed?: RunCompletedHandler; phase?: AgentPhaseHandler } = {}
  return {
    handlers,
    onRunCompleted: vi.fn((handler: RunCompletedHandler) => {
      handlers.completed = handler
      return vi.fn()
    }),
    onAgentPhase: vi.fn((handler: AgentPhaseHandler) => {
      handlers.phase = handler
      return vi.fn()
    }),
    subscribe: vi.fn(() => vi.fn()),
    listActiveRuns: vi.fn(async () => []),
    querySessionControl: vi.fn(async () => ({
      contractVersion: 2,
      requestId: 'empty',
      outcome: { operation: 'requests-list', requests: [] },
    })),
  }
})

vi.mock('@/shared/lib/ipc', () => ({
  api: {
    getSessionDetail: vi.fn(),
    listActiveRuns: monitorMocks.listActiveRuns,
    onAgentEvent: monitorMocks.subscribe,
    onAgentPhase: monitorMocks.onAgentPhase,
    onRunCompleted: monitorMocks.onRunCompleted,
    onWaggleTurnEvent: monitorMocks.subscribe,
    onWorktreeLaunch: monitorMocks.subscribe,
    querySessionControl: monitorMocks.querySessionControl,
    updateSessionTreeUiState: vi.fn(async () => undefined),
  },
}))

const SESSION_ID = SessionId('session-host-lost')

// QA round 6 of #599: a killed Host's Session kept saying "Working · Thinking for 2m".
describe('a Run the window settled because its Session Host exited', () => {
  beforeEach(() => {
    useSessionStore.setState({ sessions: [] })
    useHostLostRunStore.setState({ runs: new Map() })
    useSessionStatusStore.setState({
      statuses: new Map(),
      completedAt: new Map(),
      statusUpdatedAt: new Map(),
      lastVisitedAt: new Map(),
      phases: new Map(),
    })
  })

  it('stops working without reading as done, and is recorded as lost with the Host', () => {
    vi.spyOn(Date, 'now').mockReturnValue(9_000)
    useSessionStatusStore.getState().setStatus(SESSION_ID, 'working', 100)
    renderHook(() => useSessionStatusMonitor())

    act(() =>
      monitorMocks.handlers.completed?.({ sessionId: SESSION_ID, runId: 'run-1', hostLost: true }),
    )

    expect(useSessionStatusStore.getState().getStatus(SESSION_ID)).toBe('idle')
    expect(useHostLostRunStore.getState().runs.get(SESSION_ID)).toEqual({
      runId: 'run-1',
      lostAt: 9_000,
    })
  })

  it('forgets the lost Run once the Session works on a new one', () => {
    useHostLostRunStore.getState().markLost(SESSION_ID, 'run-1')
    renderHook(() => useSessionStatusMonitor())

    act(() =>
      monitorMocks.handlers.phase?.({
        sessionId: SESSION_ID,
        phase: { label: 'Thinking', startedAt: 10_000 },
      }),
    )

    expect(useHostLostRunStore.getState().runs.has(SESSION_ID)).toBe(false)
  })
})
