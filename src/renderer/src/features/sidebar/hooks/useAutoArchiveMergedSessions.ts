import type { SessionId } from '@shared/types/brand'
import type { SessionSummary, SessionTree, SessionWorkspace } from '@shared/types/session'
import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useEffectEvent, useRef } from 'react'
import { useChatStore } from '@/features/chat/state'
import { usePoppedOutSessionState } from '@/features/session-pop-out'
import { useSessionStore } from '@/features/sessions/state'
import { useUIStore } from '@/shell/ui-store'
import { eligibleMergedCleanupSessions } from '../lib/sidebar-merged-cleanup'
import type { SidebarRowState } from '../lib/sidebar-row-state'
import { hiveHomeQueenId, type QueenWorkerAttention } from '../lib/worker-attention'
import { usePinnedSessionsStore } from '../state/pinned-sessions-store'
import { useSidebarChangeRequestStore } from '../state/sidebar-change-request-store'
import { useSidebarViewStore } from '../state/sidebar-view-store'
import { archiveMergedSessionsWithUndo } from './sidebar-action-utils'

function resolvePoppedOutSession(input: {
  readonly poppedOutSessionId: SessionId | null
  readonly chatSessions: readonly SessionSummary[]
  readonly chatSessionById: ReadonlyMap<SessionId, SessionSummary>
  readonly catalogSessions: readonly SessionSummary[]
  readonly activeSessionTree: SessionTree | null
  readonly activeWorkspace: SessionWorkspace | null
}) {
  const { poppedOutSessionId } = input
  if (poppedOutSessionId === null) return undefined
  const key = String(poppedOutSessionId)
  const fromCatalog =
    input.chatSessions.find((session) => String(session.id) === key) ??
    input.catalogSessions.find((session) => String(session.id) === key) ??
    input.chatSessionById.get(poppedOutSessionId)
  if (fromCatalog !== undefined) return fromCatalog
  if (input.activeSessionTree !== null && String(input.activeSessionTree.session.id) === key) {
    return input.activeSessionTree.session
  }
  if (input.activeWorkspace !== null && String(input.activeWorkspace.tree.session.id) === key) {
    return input.activeWorkspace.tree.session
  }
  return undefined
}

function isActiveSessionKnown(input: {
  readonly activeSessionId: string | null
  readonly activeHiveRootId: string | null
  readonly chatSessions: readonly SessionSummary[]
  readonly catalogSessions: readonly SessionSummary[]
}) {
  if (input.activeSessionId === null || input.activeHiveRootId !== null) return true
  return (
    input.chatSessions.some((session) => String(session.id) === input.activeSessionId) ||
    input.catalogSessions.some((session) => String(session.id) === input.activeSessionId)
  )
}

/**
 * Opt-in automatic archiving for idle, unpinned, non-active Sessions whose Linked change request
 * has merged (ADR 0093, 2026-12-27 amendment). Off by default in Settings › Appearance.
 * Waits until `pinsLoaded` and pop-out state are hydrated so pinned or popped-out sessions can
 * never be archived before their state loads.
 */
export function useAutoArchiveMergedSessions(input: {
  readonly listedSessions: readonly SessionSummary[]
  readonly stateOf: (session: SessionSummary) => SidebarRowState
  readonly workerAttentionOf: (queenId: string) => QueenWorkerAttention
  readonly activeSessionId: string | null
  readonly activeHiveRootId?: string | null
}) {
  const enabled = useSidebarViewStore((s) => s.rowDisplayPrefs.autoArchiveMerged)
  const changeRequestRows = useSidebarChangeRequestStore((s) => s.rows)
  const pins = usePinnedSessionsStore((s) => s.pins)
  const pinsLoaded = usePinnedSessionsStore((s) => s.pinsLoaded)
  const { poppedOutSessionId, known: popOutKnown } = usePoppedOutSessionState()
  const chatSessions = useChatStore((s) => s.sessions)
  const chatSessionById = useChatStore((s) => s.sessionById)
  const catalogSessions = useSessionStore((s) => s.sessions)
  const activeSessionTree = useSessionStore((s) => s.activeSessionTree)
  const activeWorkspace = useSessionStore((s) => s.activeWorkspace)
  const queryClient = useQueryClient()
  const showToast = useUIStore((s) => s.showToast)
  const showActionToast = useUIStore((s) => s.showActionToast)
  const attemptedRef = useRef<Set<string>>(new Set())

  const pinnedSessionIds = new Set(pins.map((pin) => String(pin.sessionId)))
  const poppedOutKey = poppedOutSessionId === null ? null : String(poppedOutSessionId)
  const poppedOutSession = resolvePoppedOutSession({
    poppedOutSessionId,
    chatSessions,
    chatSessionById,
    catalogSessions,
    activeSessionTree,
    activeWorkspace,
  })
  const poppedOutHiveRootId = hiveHomeQueenId(poppedOutSession)
  const activeHiveRootId = input.activeHiveRootId ?? null
  const activeSessionKnown = isActiveSessionKnown({
    activeSessionId: input.activeSessionId,
    activeHiveRootId,
    chatSessions,
    catalogSessions,
  })
  // Fail closed: if a popped-out or active Session is absent from loaded catalogs (e.g. an
  // unpinned Worker), exclude Queens with Workers until its lineage is resolved.
  const excludeQueensWithWorkers =
    (poppedOutKey !== null && poppedOutSession === undefined) || !activeSessionKnown
  const ready = enabled && pinsLoaded && popOutKnown
  const eligible = ready
    ? eligibleMergedCleanupSessions({
        sessions: input.listedSessions,
        stateOf: input.stateOf,
        changeRequestRows,
        pinnedSessionIds,
        workerAttentionOf: input.workerAttentionOf,
        activeSessionId: input.activeSessionId,
        activeHiveRootId,
        poppedOutSessionId: poppedOutKey,
        poppedOutHiveRootId,
        excludeQueensWithWorkers,
        forAutoArchive: true,
      })
    : []
  const eligibleKey = eligible.map((session) => String(session.id)).join(',')

  const runAutoArchive = useEffectEvent(() => {
    const fresh = eligible.filter((session) => !attemptedRef.current.has(String(session.id)))
    if (fresh.length === 0) return
    for (const session of fresh) attemptedRef.current.add(String(session.id))

    void archiveMergedSessionsWithUndo({
      sessions: fresh,
      verb: 'Auto-archived',
      queryClient,
      showToast,
      showActionToast,
    })
  })

  useEffect(() => {
    if (!enabled) {
      attemptedRef.current.clear()
      return
    }
    if (ready && eligibleKey !== '') runAutoArchive()
  }, [enabled, ready, eligibleKey])
}
