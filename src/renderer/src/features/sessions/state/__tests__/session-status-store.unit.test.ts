import { SessionId } from '@shared/types/brand'
import type { SessionSummary } from '@shared/types/session'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const apiMocks = vi.hoisted(() => ({ updateSessionTreeUiState: vi.fn() }))

vi.mock('@/shared/lib/ipc', () => ({ api: apiMocks }))

import { useSessionStatusStore } from '../session-status-store'

const ID_A = SessionId('session-a')
const ID_B = SessionId('session-b')

describe('session-status-store', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    apiMocks.updateSessionTreeUiState.mockResolvedValue(undefined)
    useSessionStatusStore.setState({
      statuses: new Map(),
      completedAt: new Map(),
      runStartedAt: new Map(),
      lastTurnDurationMs: new Map(),
      statusUpdatedAt: new Map(),
      lastVisitedAt: new Map(),
      phases: new Map(),
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  describe('setStatus with completedAt tracking', () => {
    it('records completedAt when setting a terminal status', () => {
      const now = 1000
      vi.spyOn(Date, 'now').mockReturnValue(now)

      useSessionStatusStore.getState().setStatus(ID_A, 'completed', Date.now())

      expect(useSessionStatusStore.getState().statuses.get(ID_A)).toBe('completed')
      expect(useSessionStatusStore.getState().completedAt.get(ID_A)).toBe(now)
    })

    it('records completedAt for error status', () => {
      const now = 2000
      vi.spyOn(Date, 'now').mockReturnValue(now)

      useSessionStatusStore.getState().setStatus(ID_A, 'error', Date.now())

      expect(useSessionStatusStore.getState().statuses.get(ID_A)).toBe('error')
      expect(useSessionStatusStore.getState().completedAt.get(ID_A)).toBe(now)
    })

    it('clears completedAt when setting a live status', () => {
      vi.spyOn(Date, 'now').mockReturnValue(1000)
      useSessionStatusStore.getState().setStatus(ID_A, 'completed', Date.now())
      expect(useSessionStatusStore.getState().completedAt.has(ID_A)).toBe(true)

      useSessionStatusStore.getState().setStatus(ID_A, 'working', Date.now())
      expect(useSessionStatusStore.getState().completedAt.has(ID_A)).toBe(false)
    })

    it('clears completedAt when setting idle', () => {
      vi.spyOn(Date, 'now').mockReturnValue(1000)
      useSessionStatusStore.getState().setStatus(ID_A, 'error', Date.now())
      expect(useSessionStatusStore.getState().completedAt.has(ID_A)).toBe(true)

      useSessionStatusStore.getState().setStatus(ID_A, 'idle', Date.now())
      expect(useSessionStatusStore.getState().completedAt.has(ID_A)).toBe(false)
      expect(useSessionStatusStore.getState().statuses.has(ID_A)).toBe(false)
    })
  })

  describe('markVisited', () => {
    it('sets and persists lastVisitedAt to current time', () => {
      const now = 5000
      vi.spyOn(Date, 'now').mockReturnValue(now)

      useSessionStatusStore.getState().markVisited(ID_A)

      expect(useSessionStatusStore.getState().lastVisitedAt.get(ID_A)).toBe(now)
      expect(apiMocks.updateSessionTreeUiState).toHaveBeenCalledWith(ID_A, {
        lastVisitedAt: now,
      })
    })
  })

  describe('markUnread', () => {
    it('sets lastVisitedAt to the unread sentinel when completedAt exists', async () => {
      vi.spyOn(Date, 'now').mockReturnValue(1000)
      useSessionStatusStore.getState().setStatus(ID_A, 'completed', Date.now())

      vi.spyOn(Date, 'now').mockReturnValue(2000)
      useSessionStatusStore.getState().markVisited(ID_A)

      // Now the icon is "seen" — markUnread should re-show it
      useSessionStatusStore.getState().markUnread(ID_A)

      const completedAt = useSessionStatusStore.getState().completedAt.get(ID_A)
      const lastVisited = useSessionStatusStore.getState().lastVisitedAt.get(ID_A)

      expect(completedAt).toBe(1000)
      expect(lastVisited).toBe(0)
      await vi.waitFor(() =>
        expect(apiMocks.updateSessionTreeUiState).toHaveBeenLastCalledWith(ID_A, {
          lastVisitedAt: 0,
        }),
      )
    })

    it('uses the durable unread sentinel when completedAt does not exist', () => {
      const now = 3000
      vi.spyOn(Date, 'now').mockReturnValue(now)

      useSessionStatusStore.getState().markUnread(ID_B)

      expect(useSessionStatusStore.getState().lastVisitedAt.get(ID_B)).toBe(0)
    })
  })

  describe('persisted Session hydration', () => {
    function summary(
      id: SessionId,
      input: Pick<SessionSummary, 'latestRun' | 'pendingInteractionAt' | 'treeUiState'>,
    ) {
      return {
        id,
        title: String(id),
        projectPath: '/repo',
        createdAt: 1,
        updatedAt: input.latestRun?.updatedAt ?? 1,
        ...input,
      } satisfies SessionSummary
    }

    it('rebuilds terminal status and read receipt after a renderer close and reopen', () => {
      useSessionStatusStore.getState().hydratePersistedStatuses([
        summary(ID_A, {
          latestRun: { status: 'completed', updatedAt: 100 },
          treeUiState: {
            sessionId: ID_A,
            expandedNodeIds: [],
            expandedNodeIdsTouched: false,
            branchesSidebarCollapsed: false,
            lastVisitedAt: 150,
            updatedAt: 150,
          },
        }),
      ])
      expect(useSessionStatusStore.getState()).toMatchObject({
        statuses: new Map([[ID_A, 'completed']]),
        completedAt: new Map([[ID_A, 100]]),
        lastVisitedAt: new Map([[ID_A, 150]]),
      })

      useSessionStatusStore.setState({
        statuses: new Map(),
        completedAt: new Map(),
        statusUpdatedAt: new Map(),
        lastVisitedAt: new Map(),
        phases: new Map(),
      })
      useSessionStatusStore.getState().hydratePersistedStatuses([
        summary(ID_A, {
          latestRun: { status: 'failed', updatedAt: 200 },
          treeUiState: {
            sessionId: ID_A,
            expandedNodeIds: [],
            expandedNodeIdsTouched: false,
            branchesSidebarCollapsed: false,
            lastVisitedAt: 150,
            updatedAt: 150,
          },
        }),
      ])

      expect(useSessionStatusStore.getState().statuses.get(ID_A)).toBe('error')
      expect(useSessionStatusStore.getState().completedAt.get(ID_A)).toBe(200)
      expect(useSessionStatusStore.getState().lastVisitedAt.get(ID_A)).toBe(150)
    })

    it('restores active and pending-interaction state without relying on bridge broadcasts', () => {
      useSessionStatusStore.getState().hydratePersistedStatuses([
        summary(ID_A, {
          latestRun: { status: 'active', updatedAt: 100 },
          pendingInteractionAt: 120,
          treeUiState: null,
        }),
        summary(ID_B, {
          latestRun: { status: 'active', updatedAt: 110 },
          treeUiState: null,
        }),
      ])

      expect(useSessionStatusStore.getState().statuses).toEqual(
        new Map([
          [ID_A, 'awaiting-input'],
          [ID_B, 'working'],
        ]),
      )
    })

    it('does not let a stale catalog page replace a newer live event', () => {
      useSessionStatusStore.getState().setStatus(ID_A, 'working', 300)

      useSessionStatusStore.getState().hydratePersistedStatuses([
        summary(ID_A, {
          latestRun: { status: 'completed', updatedAt: 200 },
          treeUiState: null,
        }),
      ])

      expect(useSessionStatusStore.getState().statuses.get(ID_A)).toBe('working')
      expect(useSessionStatusStore.getState().completedAt.has(ID_A)).toBe(false)
    })
  })

  describe('terminal seen/unseen logic', () => {
    it('terminal status is unseen when no visit recorded', () => {
      vi.spyOn(Date, 'now').mockReturnValue(1000)
      useSessionStatusStore.getState().setStatus(ID_A, 'completed', Date.now())

      const state = useSessionStatusStore.getState()
      const completedAt = state.completedAt.get(ID_A)
      const lastVisited = state.lastVisitedAt.get(ID_A)

      // No visit → unseen
      expect(completedAt).toBeDefined()
      expect(lastVisited).toBeUndefined()
    })

    it('terminal status becomes seen after visit', () => {
      vi.spyOn(Date, 'now').mockReturnValue(1000)
      useSessionStatusStore.getState().setStatus(ID_A, 'completed', Date.now())

      vi.spyOn(Date, 'now').mockReturnValue(2000)
      useSessionStatusStore.getState().markVisited(ID_A)

      const state = useSessionStatusStore.getState()
      const completedAt = state.completedAt.get(ID_A)
      const lastVisited = state.lastVisitedAt.get(ID_A)

      expect(completedAt).toBe(1000)
      expect(lastVisited).toBe(2000)
      // completedAt <= lastVisited → seen
      expect(completedAt).toBeDefined()
      expect(lastVisited).toBeDefined()
      expect(completedAt).toBeLessThanOrEqual(lastVisited ?? 0)
    })

    it('markUnread makes a seen terminal status unseen again', () => {
      vi.spyOn(Date, 'now').mockReturnValue(1000)
      useSessionStatusStore.getState().setStatus(ID_A, 'error', Date.now())

      vi.spyOn(Date, 'now').mockReturnValue(2000)
      useSessionStatusStore.getState().markVisited(ID_A)

      useSessionStatusStore.getState().markUnread(ID_A)

      const state = useSessionStatusStore.getState()
      const completedAt = state.completedAt.get(ID_A)
      const lastVisited = state.lastVisitedAt.get(ID_A)

      // completedAt > lastVisited → unseen
      expect(completedAt).toBeDefined()
      expect(lastVisited).toBeDefined()
      expect(completedAt).toBeGreaterThan(lastVisited ?? 0)
    })
  })

  describe('clearStatus', () => {
    it('removes both status and completedAt', () => {
      vi.spyOn(Date, 'now').mockReturnValue(1000)
      useSessionStatusStore.getState().setStatus(ID_A, 'completed', Date.now())

      useSessionStatusStore.getState().clearStatus(ID_A)

      expect(useSessionStatusStore.getState().statuses.has(ID_A)).toBe(false)
      expect(useSessionStatusStore.getState().completedAt.has(ID_A)).toBe(false)
    })
  })

  /**
   * The phase already crossed IPC and was thrown away, used only to infer that a session
   * was alive. Keeping the label is what lets a row say "Refactoring" rather than repeating
   * "Working".
   */
  describe('phases', () => {
    it('retains the phase label per session', () => {
      useSessionStatusStore.getState().setPhase(ID_A, 'Refactoring')
      useSessionStatusStore.getState().setPhase(ID_B, 'Testing')

      expect(useSessionStatusStore.getState().getPhase(ID_A)).toBe('Refactoring')
      expect(useSessionStatusStore.getState().getPhase(ID_B)).toBe('Testing')
    })

    it('reports no phase for a session that never reported one', () => {
      expect(useSessionStatusStore.getState().getPhase(ID_A)).toBeNull()
    })

    it('clears the phase when set to null', () => {
      useSessionStatusStore.getState().setPhase(ID_A, 'Thinking')
      useSessionStatusStore.getState().setPhase(ID_A, null)

      expect(useSessionStatusStore.getState().getPhase(ID_A)).toBeNull()
      expect(useSessionStatusStore.getState().phases.has(ID_A)).toBe(false)
    })

    it('keeps state identity stable when the phase is unchanged', () => {
      useSessionStatusStore.getState().setPhase(ID_A, 'Writing')
      const before = useSessionStatusStore.getState().phases

      useSessionStatusStore.getState().setPhase(ID_A, 'Writing')

      expect(useSessionStatusStore.getState().phases).toBe(before)
    })

    // A finished run is not doing anything, so a stale label must not outlive it.
    it('drops the phase when a run reaches a terminal status', () => {
      useSessionStatusStore.getState().setPhase(ID_A, 'Executing')
      useSessionStatusStore.getState().setStatus(ID_A, 'completed', Date.now())

      expect(useSessionStatusStore.getState().getPhase(ID_A)).toBeNull()
    })

    it('drops the phase on error too', () => {
      useSessionStatusStore.getState().setPhase(ID_A, 'Debugging')
      useSessionStatusStore.getState().setStatus(ID_A, 'error', Date.now())

      expect(useSessionStatusStore.getState().getPhase(ID_A)).toBeNull()
    })

    it('keeps the phase while a run is still working', () => {
      useSessionStatusStore.getState().setPhase(ID_A, 'Planning')
      useSessionStatusStore.getState().setStatus(ID_A, 'working', Date.now())

      expect(useSessionStatusStore.getState().getPhase(ID_A)).toBe('Planning')
    })

    it('clearStatus forgets the phase as well', () => {
      useSessionStatusStore.getState().setPhase(ID_A, 'Researching')
      useSessionStatusStore.getState().clearStatus(ID_A)

      expect(useSessionStatusStore.getState().getPhase(ID_A)).toBeNull()
    })
  })

  describe('run duration seeding', () => {
    it('seeds runStartedAt from sourceUpdatedAt on setStatus for hydrated in-flight runs', () => {
      vi.spyOn(Date, 'now').mockReturnValue(60_000)
      useSessionStatusStore.getState().setStatus(ID_A, 'working', 5_000)

      expect(useSessionStatusStore.getState().runStartedAt.get(ID_A)).toBe(5_000)
    })

    it('starts markWaggleRunning timing from now rather than the previous run’s stale statusUpdatedAt', () => {
      const nowSpy = vi.spyOn(Date, 'now')
      nowSpy.mockReturnValue(1_000)
      useSessionStatusStore.getState().setStatus(ID_A, 'completed', 1_000)

      nowSpy.mockReturnValue(60_000)
      useSessionStatusStore.getState().markWaggleRunning(ID_A)

      expect(useSessionStatusStore.getState().runStartedAt.get(ID_A)).toBe(60_000)
    })
  })
})
