import { SessionId } from '@shared/types/brand'
import type { ActiveRunInfo } from '@shared/types/background-run'
import type { IpcEventChannelMap } from '@shared/types/ipc-events'
import { fromPartial } from '@total-typescript/shoehorn'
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
    listActiveRuns: vi.fn(async () => {
      const runs: ActiveRunInfo[] = []
      return runs
    }),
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
    useHostLostRunStore.setState({ runs: new Map(), watchedSince: new Map() })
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

  /*
   * Review of #663 (Q5): the window that sees a Session's Run working keeps when it first did, so
   * a Host's later record of that Run's interruption says the Session Host stopped, even when the
   * window noticed only after the next Host was up.
   */
  it('keeps when it first saw each Session run, from the Host it reached or a phase', async () => {
    const hydrated = SessionId('session-running-at-open')
    monitorMocks.listActiveRuns.mockResolvedValueOnce(
      fromPartial([{ sessionId: hydrated, activity: 'agent-run', mode: 'classic', startedAt: 1 }]),
    )
    const now = vi.spyOn(Date, 'now').mockReturnValue(9_000)
    renderHook(() => useSessionStatusMonitor())
    await act(async () => undefined)

    act(() =>
      monitorMocks.handlers.phase?.({
        sessionId: SESSION_ID,
        phase: { label: 'Thinking', startedAt: 1 },
      }),
    )
    now.mockReturnValue(12_000)
    act(() =>
      monitorMocks.handlers.phase?.({
        sessionId: SESSION_ID,
        phase: { label: 'Writing', startedAt: 2 },
      }),
    )

    expect(useHostLostRunStore.getState().watchedSince).toEqual(
      new Map([
        [hydrated, 9_000],
        [SESSION_ID, 9_000],
      ]),
    )
  })
})
