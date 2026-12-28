import type { SessionSummary } from '@shared/types/session'
import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useEffectEvent, useRef } from 'react'
import { useChatStore } from '@/features/chat/state'
import { useSessionStore } from '@/features/sessions/state'
import { refreshArchivedSessions } from '@/queries/archived-sessions'
import { api } from '@/shared/lib/ipc'
import { useUIStore } from '@/shell/ui-store'
import { archiveWorkspaceOwner } from '@/shell/workspace-panel-cleanup'
import { eligibleMergedCleanupSessions } from '../lib/sidebar-merged-cleanup'
import type { SidebarRowState } from '../lib/sidebar-row-state'
import type { QueenWorkerAttention } from '../lib/worker-attention'
import { usePinnedSessionsStore } from '../state/pinned-sessions-store'
import { useSidebarChangeRequestStore } from '../state/sidebar-change-request-store'
import { useSidebarViewStore } from '../state/sidebar-view-store'

/**
 * Opt-in automatic archiving for idle, unpinned, non-active Sessions whose Linked change request
 * has merged (ADR 0093, 2026-12-27 amendment). Off by default in Settings › Appearance.
 */
export function useAutoArchiveMergedSessions(input: {
  readonly listedSessions: readonly SessionSummary[]
  readonly stateOf: (session: SessionSummary) => SidebarRowState
  readonly workerAttentionOf: (queenId: string) => QueenWorkerAttention
  readonly activeSessionId: string | null
}) {
  const enabled = useSidebarViewStore((s) => s.rowDisplayPrefs.autoArchiveMerged)
  const changeRequestRows = useSidebarChangeRequestStore((s) => s.rows)
  const pins = usePinnedSessionsStore((s) => s.pins)
  const queryClient = useQueryClient()
  const showPersistentToast = useUIStore((s) => s.showPersistentToast)
  const attemptedRef = useRef<Set<string>>(new Set())

  const pinnedSessionIds = new Set(pins.map((pin) => String(pin.sessionId)))
  const eligible = enabled
    ? eligibleMergedCleanupSessions({
        sessions: input.listedSessions,
        stateOf: input.stateOf,
        changeRequestRows,
        pinnedSessionIds,
        workerAttentionOf: input.workerAttentionOf,
        activeSessionId: input.activeSessionId,
        forAutoArchive: true,
      })
    : []
  const eligibleKey = eligible.map((session) => String(session.id)).join(',')

  const runAutoArchive = useEffectEvent(() => {
    const fresh = eligible.filter((session) => !attemptedRef.current.has(String(session.id)))
    if (fresh.length === 0) return
    const ids = fresh.map((session) => session.id)
    for (const id of ids) attemptedRef.current.add(String(id))

    void Promise.all(
      ids.map(async (sessionId) => {
        await api.archiveSession(sessionId)
        await archiveWorkspaceOwner(String(sessionId))
      }),
    )
      .then(() =>
        Promise.all([
          useChatStore.getState().loadSessions(),
          useSessionStore.getState().loadSessions(),
          refreshArchivedSessions(queryClient),
        ]),
      )
      .then(() => {
        showPersistentToast({
          message: `Auto-archived ${String(ids.length)} merged session${ids.length === 1 ? '' : 's'}`,
          dismissible: true,
          action: {
            label: 'Undo',
            onClick: () => {
              void Promise.all(ids.map((id) => api.unarchiveSession(id))).then(() =>
                Promise.all([
                  useChatStore.getState().loadSessions(),
                  useSessionStore.getState().loadSessions(),
                  refreshArchivedSessions(queryClient),
                ]),
              )
            },
          },
        })
      })
      .catch(() => {
        // Keep ids in attemptedRef so a transient failure does not retry in a tight loop.
      })
  })

  useEffect(() => {
    if (!enabled) {
      attemptedRef.current.clear()
      return
    }
    if (eligibleKey !== '') runAutoArchive()
  }, [enabled, eligibleKey])
}
