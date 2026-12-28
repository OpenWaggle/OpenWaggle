import type { SessionSummary } from '@shared/types/session'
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

/**
 * Opt-in automatic archiving for idle, unpinned, non-active Sessions whose Linked change request
 * has merged (ADR 0093, 2026-12-27 amendment). Off by default in Settings › Appearance.
 * Waits until `pinsLoaded` is true so pinned sessions can never be archived before pins hydrate.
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
  const queryClient = useQueryClient()
  const showToast = useUIStore((s) => s.showToast)
  const showActionToast = useUIStore((s) => s.showActionToast)
  const attemptedRef = useRef<Set<string>>(new Set())

  const pinnedSessionIds = new Set(pins.map((pin) => String(pin.sessionId)))
  const poppedOutKey = poppedOutSessionId === null ? null : String(poppedOutSessionId)
  const poppedOutSession =
    poppedOutKey === null
      ? undefined
      : (chatSessions.find((session) => String(session.id) === poppedOutKey) ??
        catalogSessions.find((session) => String(session.id) === poppedOutKey))
  const poppedOutHiveRootId = hiveHomeQueenId(poppedOutSession)
  const ready = enabled && pinsLoaded && popOutKnown
  const eligible = ready
    ? eligibleMergedCleanupSessions({
        sessions: input.listedSessions,
        stateOf: input.stateOf,
        changeRequestRows,
        pinnedSessionIds,
        workerAttentionOf: input.workerAttentionOf,
        activeSessionId: input.activeSessionId,
        activeHiveRootId: input.activeHiveRootId ?? null,
        poppedOutSessionId: poppedOutKey,
        poppedOutHiveRootId,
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
