import { matchBy } from '@diegogbrisa/ts-match'
import type { SessionId } from '@shared/types/brand'
import { SESSION_QUERY_CONTRACT_VERSION } from '@shared/types/session-query'
import { type SessionStatus, TERMINAL_STATUSES } from '@shared/types/session-status'
import { loadInBatches } from '@shared/utils/batches'
import { useEffect } from 'react'
import { isTerminalTransportEvent } from '@/features/chat/lib'
import { useBackgroundRunStore, useChatStore } from '@/features/chat/state'
import {
  settleRunLostWithHost,
  useHostLostRunStore,
} from '@/features/sessions/state/host-lost-run-store'
import { useReaderPlaceStore } from '@/features/sessions/state/reader-place-store'
import { useSessionStatusStore } from '@/features/sessions/state/session-status-store'
import { useSessionStore } from '@/features/sessions/state/session-store'
import { subscribeAgentEvents } from '@/shared/lib/agent-event-hub'
import { api } from '@/shared/lib/ipc'
import { createRendererLogger } from '@/shared/lib/logger'
import { useActiveParentWorkerVisit } from './useActiveParentWorkerVisit'

const RUNTIME_HYDRATION_CONCURRENCY = 8
const logger = createRendererLogger('session-status-monitor')

async function listPendingNonNotifyInteractions(sessionId: SessionId) {
  const response = await api.querySessionControl({
    contractVersion: SESSION_QUERY_CONTRACT_VERSION,
    requestId: crypto.randomUUID(),
    query: { operation: 'requests-list', sessionId },
  })
  if (response.outcome.operation !== 'requests-list' || !('requests' in response.outcome)) {
    return null
  }
  return response.outcome.requests.filter((request) => request.kind !== 'notify')
}

async function hydrateLiveSessionStatuses(input: {
  readonly cancelled: () => boolean
  readonly completedDuringHydration: (sessionId: SessionId) => boolean
  readonly setStatus: (sessionId: SessionId, status: SessionStatus, updatedAt: number) => void
  readonly registerWaggleRun: (sessionId: SessionId) => void
}) {
  const runs = await api.listActiveRuns()
  if (input.cancelled()) return

  for (const run of runs) {
    if (input.completedDuringHydration(run.sessionId)) continue
    useHostLostRunStore.getState().markWatched(run.sessionId)
    const waggle = run.activity === 'agent-run' && run.mode === 'waggle'
    if (waggle) input.registerWaggleRun(run.sessionId)
    input.setStatus(run.sessionId, waggle ? 'waggle-running' : 'working', run.startedAt)
  }
  void loadRunningWorkerParents(
    runs.map((run) => run.sessionId),
    input.cancelled,
  ).catch((error: unknown) => {
    logger.warn('Failed to load the parents of running Workers', { error: String(error) })
  })
  for (let offset = 0; offset < runs.length; offset += RUNTIME_HYDRATION_CONCURRENCY) {
    const pages = await Promise.allSettled(
      runs
        .slice(offset, offset + RUNTIME_HYDRATION_CONCURRENCY)
        .filter((run) => !input.completedDuringHydration(run.sessionId))
        .map(async (run) => {
          const requests = await listPendingNonNotifyInteractions(run.sessionId)
          if (!requests) return null
          const oldest = requests.reduce<number | null>(
            (current, request) =>
              current === null || request.createdAt < current ? request.createdAt : current,
            null,
          )
          return oldest === null ? null : { sessionId: run.sessionId, createdAt: oldest }
        }),
    )
    if (input.cancelled()) return
    for (const page of pages) {
      if (page.status === 'rejected') {
        logger.warn('Failed to hydrate pending Session interaction', {
          error: String(page.reason),
        })
        continue
      }
      if (!page.value) continue
      if (input.completedDuringHydration(page.value.sessionId)) continue
      input.setStatus(page.value.sessionId, 'awaiting-input', page.value.createdAt)
    }
  }
}

/** The Host reads at most this many Session ids per catalog request. */
const SESSION_IDS_PER_REQUEST = 100

/**
 * A parent whose Workers already run when the window opens reads Working only once its catalog
 * entry is loaded (ADR 0065). The first catalog page may not hold it, so the parent and the Hive
 * root of every running Worker are read in; a deeper ancestor arrives with its next Worker change.
 */
async function loadRunningWorkerParents(
  runningSessionIds: readonly SessionId[],
  cancelled: () => boolean,
) {
  if (runningSessionIds.length === 0) return
  const ids = [...new Set(runningSessionIds)]
  const running = await loadInBatches(
    ids,
    SESSION_IDS_PER_REQUEST,
    (batch) => api.listSessionsByIds(batch),
    cancelled,
  )
  if (cancelled()) return
  const loaded = new Set(useSessionStore.getState().sessions.map((session) => String(session.id)))
  const parents = new Set<SessionId>()
  for (const session of running) {
    for (const id of [session.lineage?.parentSessionId, session.lineage?.hiveRootSessionId]) {
      if (id !== undefined && !loaded.has(String(id))) parents.add(id)
    }
  }
  if (parents.size > 0) await useSessionStore.getState().refreshCatalogSessions([...parents])
}

/**
 * The reader is looking at this Session: it is the active one and no full page (Settings or a
 * Sidebar page) is open over it. The active Session survives a visit to such a page, so on its own
 * it would mark a Run the reader never saw as seen, and its row would never show Done.
 */
function isReaderViewing(sessionId: SessionId) {
  return (
    sessionId === useChatStore.getState().activeSessionId &&
    !useReaderPlaceStore.getState().onFullPage
  )
}

/**
 * Subscribes to agent lifecycle events and maintains per-session status
 * in the session-status store. Mounted once at workspace level.
 *
 * When a terminal status arrives for the currently active session,
 * it is immediately marked as visited so the icon doesn't flash.
 */
export function useSessionStatusMonitor() {
  const setStatus = useSessionStatusStore((s) => s.setStatus)
  const markWaggleRunning = useSessionStatusStore((s) => s.markWaggleRunning)
  const markRunCompleted = useSessionStatusStore((s) => s.markRunCompleted)
  const setPhase = useSessionStatusStore((s) => s.setPhase)
  const markVisited = useSessionStatusStore((s) => s.markVisited)
  const hydratePersistedStatuses = useSessionStatusStore((s) => s.hydratePersistedStatuses)
  const catalogSessions = useSessionStore((s) => s.sessions)
  useActiveParentWorkerVisit()

  useEffect(() => {
    hydratePersistedStatuses(catalogSessions)
  }, [catalogSessions, hydratePersistedStatuses])

  useEffect(() => {
    let cancelled = false
    const activeWaggleSessions = new Set<SessionId>()
    const completedDuringHydration = new Set<SessionId>()

    function setStatusWithVisitCheck(
      sessionId: SessionId,
      status: SessionStatus,
      updatedAt: number,
    ) {
      setStatus(sessionId, status, updatedAt)
      // If the user is currently viewing this session and it's a terminal status, auto-mark visited
      if (TERMINAL_STATUSES.has(status)) {
        completedDuringHydration.add(sessionId)
        if (isReaderViewing(sessionId)) markVisited(sessionId)
      }
    }

    function setTransientStatus(sessionId: SessionId, status: SessionStatus, updatedAt: number) {
      if (useSessionStatusStore.getState().getStatus(sessionId) === 'awaiting-input') return
      setStatusWithVisitCheck(sessionId, status, updatedAt)
    }

    async function reconcileResolvedInteraction(sessionId: SessionId, resolvedAt: number) {
      const pending = await listPendingNonNotifyInteractions(sessionId)
      if (cancelled || !pending) return
      if (TERMINAL_STATUSES.has(useSessionStatusStore.getState().getStatus(sessionId))) return
      if (pending.length > 0) {
        const sourceUpdatedAt = pending.reduce(
          (latest, request) => Math.max(latest, request.createdAt),
          resolvedAt,
        )
        setStatusWithVisitCheck(sessionId, 'awaiting-input', sourceUpdatedAt)
        return
      }
      setStatusWithVisitCheck(
        sessionId,
        activeWaggleSessions.has(sessionId) ? 'waggle-running' : 'working',
        resolvedAt,
      )
    }

    const unsubPhase = api.onAgentPhase(({ sessionId, phase }) => {
      // Keep the label, not just the fact that something happened. A row can then say what
      // the agent is doing rather than repeating that it is busy.
      setPhase(sessionId, phase?.label ?? null)
      if (!phase) return
      useHostLostRunStore.getState().clear(sessionId)
      useHostLostRunStore.getState().markWatched(sessionId)
      // Don't downgrade waggle-running to working
      if (activeWaggleSessions.has(sessionId)) return
      setTransientStatus(sessionId, 'working', phase.startedAt)
    })

    const unsubCompleted = api.onRunCompleted(({ sessionId, continues, hostLost, runId }) => {
      // The Session went straight on to a queued Follow-up; it is still running.
      if (continues) return
      completedDuringHydration.add(sessionId)
      activeWaggleSessions.delete(sessionId)
      if (hostLost) settleRunLostWithHost(sessionId, runId)
      else markRunCompleted(sessionId)
      if (isReaderViewing(sessionId)) markVisited(sessionId)
      void useBackgroundRunStore.getState().reconcileTerminalRun(sessionId)
    })

    const unsubWorktreeLaunch = api.onWorktreeLaunch(({ sessionId, launch }) => {
      useBackgroundRunStore.getState().setWorktreeLaunch(sessionId, launch)
      if (launch?.status === 'running') {
        setTransientStatus(sessionId, 'connecting', launch.updatedAt)
      }
    })

    const unsubWaggleTurn = api.onWaggleTurnEvent(({ sessionId, event }) => {
      matchBy(event, 'type')
        .with('collaboration-pending', 'turn-start', () => {
          activeWaggleSessions.add(sessionId)
          // Waggle turn events have no source timestamp. Do not let receipt time
          // outrank the Host's durable Run settlement.
          if (useSessionStatusStore.getState().getStatus(sessionId) !== 'awaiting-input') {
            markWaggleRunning(sessionId)
          }
        })
        // Terminal waggle events transition to 'completed' via onRunCompleted above.
        .otherwise(() => undefined)
    })

    const unsubEvent = subscribeAgentEvents(({ sessionId, event }) => {
      matchBy(event, 'type')
        .with('agent_start', () => {
          if (!activeWaggleSessions.has(sessionId)) {
            setTransientStatus(sessionId, 'connecting', event.timestamp)
          }
        })
        .with('agent_end', (value) => {
          if (value.reason === 'error') {
            setStatusWithVisitCheck(sessionId, 'error', value.timestamp)
            return
          }
          if (isTerminalTransportEvent(value)) {
            setStatusWithVisitCheck(sessionId, 'completed', value.timestamp)
          }
        })
        .with('agent_interaction_request', (value) => {
          if (value.interaction.kind !== 'notify') {
            setStatusWithVisitCheck(sessionId, 'awaiting-input', value.timestamp)
          }
        })
        .with('agent_interaction_resolved', (value) => {
          if (value.kind === 'notify') return
          void reconcileResolvedInteraction(sessionId, value.timestamp).catch((error: unknown) => {
            logger.warn('Failed to reconcile pending Session interactions', {
              sessionId,
              error: String(error),
            })
          })
        })
        .with('message_update', (value) => {
          matchBy(value.assistantMessageEvent, 'type')
            .with('text_delta', 'toolcall_start', () => {
              if (!activeWaggleSessions.has(sessionId)) {
                setTransientStatus(sessionId, 'working', value.timestamp)
              }
            })
            .otherwise(() => undefined)
        })
        .with('tool_execution_start', (value) => {
          if (!activeWaggleSessions.has(sessionId)) {
            setTransientStatus(sessionId, 'working', value.timestamp)
          }
        })
        .otherwise((value) => {
          if (isTerminalTransportEvent(value)) {
            setStatusWithVisitCheck(sessionId, 'completed', value.timestamp)
          }
        })
    })

    void hydrateLiveSessionStatuses({
      cancelled: () => cancelled,
      completedDuringHydration: (sessionId) => completedDuringHydration.has(sessionId),
      setStatus: setStatusWithVisitCheck,
      registerWaggleRun: (sessionId) => activeWaggleSessions.add(sessionId),
    }).catch((error: unknown) => {
      logger.warn('Failed to hydrate live Session statuses', { error: String(error) })
    })

    return () => {
      cancelled = true
      unsubPhase()
      unsubCompleted()
      unsubWorktreeLaunch()
      unsubWaggleTurn()
      unsubEvent()
    }
  }, [setStatus, markWaggleRunning, markRunCompleted, setPhase, markVisited])
}
