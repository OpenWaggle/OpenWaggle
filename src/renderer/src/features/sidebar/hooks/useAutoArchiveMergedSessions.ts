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
import { archiveMergedSessionsWithUndo } from './sidebar-merged-archive'

export interface LineageSessionSources {
  readonly catalogSessions: readonly SessionSummary[]
  readonly hiveSessions: readonly SessionSummary[]
  readonly chatSessions: readonly SessionSummary[]
  readonly activeSessionTree: SessionTree | null
  readonly activeWorkspace: SessionWorkspace | null
}

/**
 * Resolves a Session summary only from lineage-bearing sources so a lineage-stripped `SessionDetail`
 * or `upsertSession` entry in `useChatStore` can never masquerade as a non-Worker and bypass the
 * fail-closed Queen guard or Hive-root departure check.
 */
export function resolveLineageSession(sessionKey: string | null, sources: LineageSessionSources) {
  if (sessionKey === null) return undefined
  const fromCatalog =
    sources.catalogSessions.find((session) => String(session.id) === sessionKey) ??
    sources.hiveSessions.find((session) => String(session.id) === sessionKey)
  if (fromCatalog !== undefined) return fromCatalog
  if (
    sources.activeSessionTree !== null &&
    String(sources.activeSessionTree.session.id) === sessionKey
  ) {
    return sources.activeSessionTree.session
  }
  if (
    sources.activeWorkspace !== null &&
    String(sources.activeWorkspace.tree.session.id) === sessionKey
  ) {
    return sources.activeWorkspace.tree.session
  }
  return sources.chatSessions.find(
    (session) => String(session.id) === sessionKey && session.lineage !== undefined,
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
  const catalogSessions = useSessionStore((s) => s.sessions)
  const hiveSessions = useSessionStore((s) => s.hiveSessions)
  const activeSessionTree = useSessionStore((s) => s.activeSessionTree)
  const activeWorkspace = useSessionStore((s) => s.activeWorkspace)
  const queryClient = useQueryClient()
  const showToast = useUIStore((s) => s.showToast)
  const showActionToast = useUIStore((s) => s.showActionToast)
  const attemptedRef = useRef<Set<string>>(new Set())

  const pinnedSessionIds = new Set(pins.map((pin) => String(pin.sessionId)))
  const sources: LineageSessionSources = {
    catalogSessions,
    hiveSessions,
    chatSessions,
    activeSessionTree,
    activeWorkspace,
  }
  const poppedOutKey = poppedOutSessionId === null ? null : String(poppedOutSessionId)
  const poppedOutSession = resolveLineageSession(poppedOutKey, sources)
  const poppedOutHiveRootId = hiveHomeQueenId(poppedOutSession)
  const activeSession = resolveLineageSession(input.activeSessionId, sources)
  const activeHiveRootId = input.activeHiveRootId ?? hiveHomeQueenId(activeSession)
  const activeSessionKnown =
    input.activeSessionId === null || activeHiveRootId !== null || activeSession !== undefined
  // Fail closed: if a popped-out or active Session is absent from lineage-bearing stores (e.g. an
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
