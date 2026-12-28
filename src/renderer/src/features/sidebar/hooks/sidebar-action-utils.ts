import type { SessionId } from '@shared/types/brand'
import type { SessionSummary } from '@shared/types/session'
import type { QueryClient } from '@tanstack/react-query'
import { useComposerStore } from '@/features/composer/state'
import { refreshArchivedSessions } from '@/queries/archived-sessions'
import { api } from '@/shared/lib/ipc'
import { ipcErrorMessage } from '@/shared/lib/ipc-error-message'
import type { ToastData } from '@/shell/ui-store'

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
