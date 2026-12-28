import type { SessionId } from '@shared/types/brand'
import type { SessionSummary } from '@shared/types/session'
import { useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { Sparkles } from 'lucide-react'
import { useState } from 'react'
import { useChatStore } from '@/features/chat/state'
import { useSessionStore } from '@/features/sessions/state'
import { Button } from '@/shared/ui/Button'
import { useUIStore } from '@/shell/ui-store'
import { archiveMergedSessionsWithUndo } from '../hooks/sidebar-action-utils'
import { eligibleMergedCleanupSessions } from '../lib/sidebar-merged-cleanup'
import type { SidebarRowState } from '../lib/sidebar-row-state'
import { hiveHomeQueenId, type QueenWorkerAttention } from '../lib/worker-attention'
import { usePinnedSessionsStore } from '../state/pinned-sessions-store'
import { useSidebarChangeRequestStore } from '../state/sidebar-change-request-store'
import { useSidebarViewStore } from '../state/sidebar-view-store'

/**
 * Non-intrusive inline cleanup banner under a project heading when idle unpinned Sessions have
 * merged Linked change requests (ADR 0093, 2026-12-27 amendment). One click archives them with a
 * dismissible Undo toast.
 */
export function SidebarProjectMergedStrip({
  sessions,
  activeSessionId,
  isOnSidebarPage,
  stateOf,
  workerAttentionOf,
  onArchiveSession,
}: {
  readonly sessions: readonly SessionSummary[]
  readonly activeSessionId: string | null
  readonly isOnSidebarPage?: () => boolean
  readonly stateOf: (session: SessionSummary) => SidebarRowState
  readonly workerAttentionOf: (queenId: string) => QueenWorkerAttention
  readonly onArchiveSession?: (sessionId: SessionId) => void
}) {
  const [archiving, setArchiving] = useState(false)
  const showBanner = useSidebarViewStore((s) => s.rowDisplayPrefs.showMergedCleanupBanner)
  const autoArchive = useSidebarViewStore((s) => s.rowDisplayPrefs.autoArchiveMerged)
  const changeRequestRows = useSidebarChangeRequestStore((s) => s.rows)
  const pins = usePinnedSessionsStore((s) => s.pins)
  const pinsLoaded = usePinnedSessionsStore((s) => s.pinsLoaded)
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const showToast = useUIStore((s) => s.showToast)
  const showActionToast = useUIStore((s) => s.showActionToast)

  if (!showBanner || autoArchive || !pinsLoaded || sessions.length === 0) return null

  const pinnedSessionIds = new Set(pins.map((pin) => String(pin.sessionId)))
  const eligible = eligibleMergedCleanupSessions({
    sessions,
    stateOf,
    changeRequestRows,
    pinnedSessionIds,
    workerAttentionOf,
    activeSessionId,
    forAutoArchive: false,
  })
  if (eligible.length === 0) return null

  const count = eligible.length
  const label =
    count === 1
      ? '1 merged change request ready to archive'
      : `${String(count)} merged change requests ready to archive`

  function handleArchiveAll() {
    if (archiving) return
    if (eligible.length === 1 && eligible[0] !== undefined && onArchiveSession !== undefined) {
      onArchiveSession(eligible[0].id)
      return
    }
    setArchiving(true)
    void archiveMergedSessionsWithUndo({
      sessions: eligible,
      verb: 'Archived',
      queryClient,
      showToast,
      showActionToast,
      onArchivedIds: (succeededIds) => {
        const chat = useChatStore.getState()
        const liveActive = chat.activeSessionId
        const sessionsState = useSessionStore.getState()
        const activeTreeSession =
          sessionsState.activeSessionTree?.session.id === liveActive
            ? sessionsState.activeSessionTree.session
            : sessionsState.activeWorkspace?.tree.session.id === liveActive
              ? sessionsState.activeWorkspace.tree.session
              : undefined
        const activeSession =
          liveActive === null
            ? undefined
            : (chat.sessions.find((item) => String(item.id) === String(liveActive)) ??
              sessionsState.sessions.find((item) => String(item.id) === String(liveActive)) ??
              activeTreeSession)
        const liveActiveRootId = hiveHomeQueenId(activeSession)
        const departedActive =
          (liveActive !== null && succeededIds.some((id) => String(id) === String(liveActive))) ||
          (liveActiveRootId !== null && succeededIds.some((id) => String(id) === liveActiveRootId))
        if (departedActive) {
          if (sessionsState.draftBranch) {
            sessionsState.clearDraftBranchForSession(sessionsState.draftBranch.sessionId)
          }
          useChatStore.getState().setActiveSession(null)
          if (!isOnSidebarPage?.()) {
            void navigate({ to: '/' })
          }
        }
      },
    }).finally(() => setArchiving(false))
  }

  return (
    <div
      data-qa="sidebar-project-merged-strip"
      className="mx-1.5 mb-1 flex items-center justify-between gap-1.5 rounded-md border border-[color-mix(in_srgb,var(--color-review)_30%,transparent)] bg-[color-mix(in_srgb,var(--color-review)_10%,transparent)] px-2 py-1 text-xs text-text-secondary"
    >
      <span className="flex min-w-0 items-center gap-1.5">
        <Sparkles aria-hidden="true" className="size-3 shrink-0 text-review" />
        <span className="truncate">{label}</span>
      </span>
      <Button
        variant="unstyled"
        type="button"
        disabled={archiving}
        data-qa="sidebar-project-merged-archive"
        onClick={handleArchiveAll}
        className="shrink-0 rounded bg-[color-mix(in_srgb,var(--color-review)_22%,transparent)] px-1.5 py-0.5 font-semibold text-xs text-review transition-colors hover:bg-[color-mix(in_srgb,var(--color-review)_34%,transparent)]"
      >
        {archiving ? 'Archiving…' : 'Archive'}
      </Button>
    </div>
  )
}
