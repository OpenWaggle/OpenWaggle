import type { SessionSummary } from '@shared/types/session'
import { useQueryClient } from '@tanstack/react-query'
import { Sparkles } from 'lucide-react'
import { useChatStore } from '@/features/chat/state'
import { useSessionStore } from '@/features/sessions/state'
import { refreshArchivedSessions } from '@/queries/archived-sessions'
import { api } from '@/shared/lib/ipc'
import { Button } from '@/shared/ui/Button'
import { useUIStore } from '@/shell/ui-store'
import { archiveWorkspaceOwner } from '@/shell/workspace-panel-cleanup'
import { useSidebarRowStates } from '../hooks/useSidebarRowStates'
import { eligibleMergedCleanupSessions } from '../lib/sidebar-merged-cleanup'
import type { QueenWorkerAttention } from '../lib/worker-attention'
import { usePinnedSessionsStore } from '../state/pinned-sessions-store'
import { useSidebarChangeRequestStore } from '../state/sidebar-change-request-store'
import { useSidebarViewStore } from '../state/sidebar-view-store'

/**
 * Non-intrusive inline cleanup banner under a project heading when idle unpinned Sessions have
 * merged Linked change requests (ADR 0093, 2026-12-27 amendment). One click archives them with an
 * Undo toast.
 */
export function SidebarProjectMergedStrip({
  sessions,
  activeSessionId,
  workerAttentionOf,
}: {
  readonly sessions: readonly SessionSummary[]
  readonly activeSessionId: string | null
  readonly workerAttentionOf: (queenId: string) => QueenWorkerAttention
}) {
  const showBanner = useSidebarViewStore((s) => s.rowDisplayPrefs.showMergedCleanupBanner)
  const autoArchive = useSidebarViewStore((s) => s.rowDisplayPrefs.autoArchiveMerged)
  const changeRequestRows = useSidebarChangeRequestStore((s) => s.rows)
  const pins = usePinnedSessionsStore((s) => s.pins)
  const { stateOf } = useSidebarRowStates(sessions)
  const queryClient = useQueryClient()
  const showToast = useUIStore((s) => s.showToast)
  const showPersistentToast = useUIStore((s) => s.showPersistentToast)

  if (!showBanner || autoArchive || sessions.length === 0) return null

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
    const ids = eligible.map((session) => session.id)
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
          message: `Archived ${String(ids.length)} merged session${ids.length === 1 ? '' : 's'}`,
          dismissible: true,
          action: {
            label: 'Undo',
            onClick: () => {
              void Promise.all(ids.map((id) => api.unarchiveSession(id)))
                .then(() =>
                  Promise.all([
                    useChatStore.getState().loadSessions(),
                    useSessionStore.getState().loadSessions(),
                    refreshArchivedSessions(queryClient),
                  ]),
                )
                .catch(() => {
                  showToast('Failed to restore archived sessions.', 'error')
                })
            },
          },
        })
      })
      .catch(() => {
        showToast('Failed to archive merged sessions.', 'error')
      })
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
        data-qa="sidebar-project-merged-archive"
        onClick={handleArchiveAll}
        className="shrink-0 rounded bg-[color-mix(in_srgb,var(--color-review)_22%,transparent)] px-1.5 py-0.5 font-semibold text-xs text-review transition-colors hover:bg-[color-mix(in_srgb,var(--color-review)_34%,transparent)]"
      >
        Archive
      </Button>
    </div>
  )
}
