import type { SupportedModelId, SessionId } from '@shared/types/brand'
import type { SessionDeletionResult } from '@shared/types/chat-folder'
import type { SessionTree, SessionWorkspace } from '@shared/types/session'
import { runSessionCopyOnce } from '@/features/chat/lib'
import { useChatStore } from '@/features/chat/state'
import { useComposerStore } from '@/features/composer/state'
import { savedNotesKeptNotice } from '@/features/sessions/lib'
import { useSessionStore } from '@/features/sessions/state'
import { refreshArchivedSessions } from '@/queries/archived-sessions'
import { queryKeys } from '@/queries/query-keys'
import { api } from '@/shared/lib/ipc'
import { sessionOperationFailureMessage } from '@/shared/lib/session-operation-failure'
import type { ToastData } from '@/shell/ui-store'
import { archiveWorkspaceOwner, deleteWorkspaceOwner } from '@/shell/workspace-panel-cleanup'
import { removeSession, type SessionRemovalDeps } from './sidebar-session-removal'

interface SidebarSessionActionDeps extends SessionRemovalDeps {
  readonly activeSessionId: SessionId | null
  readonly matchingActiveSessionTree: SessionTree | null
  readonly matchingActiveWorkspace: SessionWorkspace | null
  readonly projectPath: string | null
  readonly selectedModel: SupportedModelId | undefined
  /** A toast that stays until dismissed, with one action. */
  readonly showPersistentToast: (data: ToastData) => void
  /** A toast with one button that dismisses itself after 8 s. */
  readonly showActionToast: (data: ToastData) => void
  readonly deleteSession: (
    sessionId: SessionId,
    options?: { readonly deleteSavedNotes: boolean },
  ) => Promise<SessionDeletionResult>
  readonly refreshSessionWorkspace: (sessionId: SessionId) => Promise<void>
  /** Pin or unpin the session, resolved against the current Pinned sessions. */
  readonly togglePin: (sessionId: SessionId) => void
}

export function createSidebarSessionActions(deps: SidebarSessionActionDeps) {
  return {
    archive: (sessionId: SessionId) => {
      // Archiving is reversible from the archived list and via Undo toast, so it does not ask first.
      const chatState = useChatStore.getState()
      const sessionState = useSessionStore.getState()
      const sessionTitle =
        chatState.sessions.find((item) => String(item.id) === String(sessionId))?.title ??
        chatState.sessionById.get(sessionId)?.title ??
        sessionState.sessions.find((item) => String(item.id) === String(sessionId))?.title ??
        (sessionState.activeSessionTree?.session.id === sessionId
          ? sessionState.activeSessionTree.session.title
          : undefined) ??
        'Session'
      void removeSession(deps, {
        verb: 'archive',
        sessionId,
        remove: () => api.archiveSession(sessionId),
        cleanUp: async () => {
          await archiveWorkspaceOwner(String(sessionId))
          useComposerStore.getState().clearScopedDraftsForSession(String(sessionId))
          void import('./sidebar-action-utils').then(({ showArchiveSessionUndoToast }) => {
            showArchiveSessionUndoToast(deps, sessionId, sessionTitle)
          })
        },
        refresh: () =>
          Promise.all([
            deps.loadChatSessions(),
            deps.loadSessionTrees(),
            refreshArchivedSessions(deps.queryClient),
          ]),
      })
    },
    clone: (sessionId: SessionId) => {
      void runSessionCopyOnce(sessionId, async () => {
        const { cloneSidebarSession } = await import('./sidebar-session-clone')
        await cloneSidebarSession(
          { ...deps, formatFailure: sessionOperationFailureMessage },
          sessionId,
        )
      })
    },
    delete: (sessionId: SessionId, options?: { readonly deleteSavedNotes: boolean }) => {
      void removeSession(deps, {
        verb: 'delete',
        sessionId,
        remove: () =>
          options?.deleteSavedNotes
            ? deps.deleteSession(sessionId, options)
            : deps.deleteSession(sessionId),
        // The shell's panels, terminals and previews go with the Session. The chat store cannot
        // clear them itself: the shell's features already depend on the chat store.
        cleanUp: async ({ keptChatFolders, keptWorktrees, savedNotes }) => {
          const otherNotice = savedNotes?.failure ? savedNotesKeptNotice(savedNotes.failure) : null
          const worktrees = keptWorktrees ?? []
          if (keptChatFolders.length > 0 || worktrees.length > 0 || otherNotice !== null) {
            const { announceDeletionAftermath } = await import('./sidebar-kept-chat-folders')
            announceDeletionAftermath(deps, {
              keptChatFolders,
              keptWorktrees: worktrees,
              otherNotice,
            })
          }
          await deleteWorkspaceOwner(String(sessionId))
        },
        // The chat store reloads the catalog itself after a deletion. The Hive panel's tree is
        // read again here, or a Worker deleted from it showed again until the Host's event.
        refresh: () => deps.queryClient.invalidateQueries({ queryKey: queryKeys.sessionHives }),
      })
    },
    select: (id: SessionId) => {
      deps.removalNavigation.selectSession(id)
    },
    togglePin: (id: SessionId) => {
      deps.togglePin(id)
    },
  }
}
