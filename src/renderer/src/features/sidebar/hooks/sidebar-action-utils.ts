import type { SessionId } from '@shared/types/brand'
import type { SessionSummary } from '@shared/types/session'
import type { QueryClient } from '@tanstack/react-query'
import { useChatStore } from '@/features/chat/state'
import { useComposerStore } from '@/features/composer/state'
import { useSessionStore } from '@/features/sessions/state'
import { refreshArchivedSessions } from '@/queries/archived-sessions'
import { api } from '@/shared/lib/ipc'
import { ipcErrorMessage } from '@/shared/lib/ipc-error-message'
import type { ToastData } from '@/shell/ui-store'
import { archiveWorkspaceOwner } from '@/shell/workspace-panel-cleanup'

export function errorMessage(error: unknown) {
  return ipcErrorMessage(error)
}

export function clearComposerDraftsForSessions(sessions: readonly Pick<SessionSummary, 'id'>[]) {
  for (const session of sessions) {
    useComposerStore.getState().clearScopedDraftsForSession(String(session.id))
  }
}

export function clearComposerDraftForSession(sessionId: SessionId) {
  useComposerStore.getState().clearScopedDraftsForSession(String(sessionId))
}

interface ArchiveUndoToastDeps {
  readonly queryClient: QueryClient
  readonly showToast: (message: string, variant?: ToastData['variant']) => void
  readonly showActionToast: (data: ToastData) => void
  readonly loadChatSessions: () => Promise<void>
  readonly loadSessionTrees: () => Promise<void>
}

export function showArchiveSessionUndoToast(
  deps: ArchiveUndoToastDeps,
  sessionId: SessionId,
  sessionTitle: string,
) {
  deps.showActionToast({
    message: `Archived “${sessionTitle}”`,
    dismissible: true,
    action: {
      label: 'Undo',
      onClick: () => {
        void api
          .unarchiveSession(sessionId)
          .then(() =>
            Promise.all([
              deps.loadChatSessions(),
              deps.loadSessionTrees(),
              refreshArchivedSessions(deps.queryClient),
            ]),
          )
          .catch((error: unknown) => {
            deps.showToast(`Failed to restore session: ${errorMessage(error)}`, 'error')
          })
      },
    },
  })
}

async function reloadCatalogs(queryClient: QueryClient) {
  await Promise.all([
    useChatStore.getState().loadSessions(),
    useSessionStore.getState().loadSessions(),
    refreshArchivedSessions(queryClient),
  ])
}

/**
 * Bulk-archives merged sessions using `Promise.allSettled` so partial failures still clean up,
 * refresh catalogs, and offer Undo for every session that actually archived.
 */
export async function archiveMergedSessionsWithUndo(input: {
  readonly sessions: readonly Pick<SessionSummary, 'id'>[]
  readonly verb: 'Archived' | 'Auto-archived'
  readonly queryClient: QueryClient
  readonly showToast: (message: string, variant?: ToastData['variant']) => void
  readonly showActionToast: (data: ToastData) => void
  readonly onArchivedIds?: (succeededIds: readonly SessionId[]) => void
}) {
  const results = await Promise.allSettled(
    input.sessions.map(async (session) => {
      await api.archiveSession(session.id)
      // Once the Host commits the archive, local panel cleanup failure must not demote the
      // session out of `succeededIds` (which would hide Undo and leave active state/drafts stale).
      await archiveWorkspaceOwner(String(session.id)).catch(() => undefined)
      return session.id
    }),
  )
  const succeededIds: SessionId[] = []
  let failedCount = 0
  for (const result of results) {
    if (result.status === 'fulfilled') succeededIds.push(result.value)
    else failedCount++
  }

  if (succeededIds.length === 0) {
    if (failedCount > 0 && input.verb === 'Archived') {
      input.showToast('Failed to archive merged sessions.', 'error')
    }
    return succeededIds
  }

  clearComposerDraftsForSessions(succeededIds.map((id) => ({ id })))
  input.onArchivedIds?.(succeededIds)
  await reloadCatalogs(input.queryClient).catch((error: unknown) => {
    input.showToast(`Failed to refresh sessions: ${errorMessage(error)}`, 'error')
  })

  const plural = succeededIds.length === 1 ? '' : 's'
  const suffix = failedCount > 0 ? ` (${String(failedCount)} failed)` : ''
  input.showActionToast({
    message: `${input.verb} ${String(succeededIds.length)} merged session${plural}${suffix}`,
    dismissible: true,
    action: {
      label: 'Undo',
      onClick: () => {
        void Promise.allSettled(succeededIds.map((id) => api.unarchiveSession(id)))
          .then(async (restoreResults) => {
            const restoreFailed = restoreResults.filter((r) => r.status === 'rejected').length
            await reloadCatalogs(input.queryClient)
            if (restoreFailed > 0) {
              input.showToast('Failed to restore one or more archived sessions.', 'error')
            }
          })
          .catch((error: unknown) => {
            input.showToast(`Failed to restore archived sessions: ${errorMessage(error)}`, 'error')
          })
      },
    },
  })
  return succeededIds
}
