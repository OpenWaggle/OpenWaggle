import { SessionId } from '@shared/types/brand'
import type { IpcEventChannelMap } from '@shared/types/ipc-events'
import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useChatStore } from '@/features/chat/state'
import { useReaderPlaceStore } from '@/features/sessions/state/reader-place-store'
import { useSessionStatusStore } from '@/features/sessions/state/session-status-store'
import { useSessionStore } from '@/features/sessions/state/session-store'
import { useSessionStatusMonitor } from '../useSessionStatusMonitor'

type RunCompletedHandler = (payload: IpcEventChannelMap['agent:run-completed']['payload']) => void

const mocks = vi.hoisted(() => {
  let runCompleted: RunCompletedHandler | null = null
  const subscribe = vi.fn(() => vi.fn())
  return {
    runCompleted: () => runCompleted,
    getSessionDetail: vi.fn(),
    listActiveRuns: vi.fn(),
    onRunCompleted: vi.fn((handler: RunCompletedHandler) => {
      runCompleted = handler
      return vi.fn()
    }),
    querySessionControl: vi.fn(),
    subscribe,
    updateSessionTreeUiState: vi.fn(),
  }
})

vi.mock('@/shared/lib/ipc', () => ({
  api: {
    getSessionDetail: mocks.getSessionDetail,
    listActiveRuns: mocks.listActiveRuns,
    onAgentEvent: mocks.subscribe,
    onAgentPhase: mocks.subscribe,
    onRunCompleted: mocks.onRunCompleted,
    onWaggleTurnEvent: mocks.subscribe,
    onWorktreeLaunch: mocks.subscribe,
    querySessionControl: mocks.querySessionControl,
    updateSessionTreeUiState: mocks.updateSessionTreeUiState,
  },
}))

const SESSION_ID = SessionId('session-a')

function endRunInActiveSession(onFullPage: boolean) {
  useReaderPlaceStore.setState({ onFullPage })
  renderHook(() => useSessionStatusMonitor())
  act(() => {
    mocks.runCompleted()?.({ sessionId: SESSION_ID })
  })
  return useSessionStatusStore.getState().lastVisitedAt.get(SESSION_ID)
}

describe('a Run that ends in the active Session', () => {
  beforeEach(() => {
    window.localStorage.clear()
    vi.clearAllMocks()
    mocks.listActiveRuns.mockResolvedValue([])
    mocks.getSessionDetail.mockResolvedValue(null)
    mocks.querySessionControl.mockResolvedValue({
      contractVersion: 2,
      requestId: 'empty',
      outcome: { operation: 'requests-list', sessionId: SESSION_ID, requests: [] },
    })
    mocks.updateSessionTreeUiState.mockResolvedValue(undefined)
    useSessionStore.setState({ sessions: [] })
    useSessionStatusStore.setState({
      statuses: new Map(),
      completedAt: new Map(),
      statusUpdatedAt: new Map(),
      lastVisitedAt: new Map(),
      phases: new Map(),
    })
    useChatStore.setState({ activeSessionId: SESSION_ID })
  })

  it('is seen while the reader is looking at the Session', () => {
    expect(endRunInActiveSession(false)).toBeGreaterThan(0)
  })

  it('is not seen while Settings or a Sidebar page is open over it (ADR 0093)', () => {
    expect(endRunInActiveSession(true)).toBeUndefined()
  })
})
