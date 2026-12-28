import type { SupportedModelId, SessionId } from '@shared/types/brand'
import { SessionNodeId } from '@shared/types/brand'
import type { SessionDeletionResult } from '@shared/types/chat-folder'
import type { SessionTree, SessionWorkspace } from '@shared/types/session'
import { resolveCurrentConversationNode, runSessionCopyOnce } from '@/features/chat/lib'
import { useChatStore } from '@/features/chat/state'
import { buildPendingSessionDraftContextKey } from '@/features/composer/lib'
import { useComposerStore } from '@/features/composer/state'
import { savedNotesKeptNotice } from '@/features/sessions/lib'
import { useSessionStore } from '@/features/sessions/state'
import { refreshArchivedSessions } from '@/queries/archived-sessions'
import { queryKeys } from '@/queries/query-keys'
import { api } from '@/shared/lib/ipc'
import { sessionOperationFailureMessage } from '@/shared/lib/session-operation-failure'
import type { ToastData } from '@/shell/ui-store'
import { archiveWorkspaceOwner, deleteWorkspaceOwner } from '@/shell/workspace-panel-cleanup'
import { clearComposerDraftForSession, showArchiveSessionUndoToast } from './sidebar-action-utils'
import { announceDeletionAftermath } from './sidebar-kept-chat-folders'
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

function setComposerTextValue(text: string) {
  const composer = useComposerStore.getState()
  composer.setInput(text)
  composer.setCursorIndex(text.length)
  const editor = composer.lexicalEditor
  if (!editor) return
  void import('@/features/composer/lib').then(({ setEditorText }) => {
    const current = useComposerStore.getState()
    if (current.lexicalEditor === editor && current.input === text) {
      setEditorText(editor, text)
    }
  })
}

function activateClonedSession(deps: SidebarSessionActionDeps, sessionId: SessionId) {
  // The clone has no hydrated workspace yet, so its first draft is the Session's pending draft.
  useComposerStore
    .getState()
    .switchScopedDraftContext(buildPendingSessionDraftContextKey(sessionId), {
      input: '',
      attachments: [],
    })
  setComposerTextValue('')
  useChatStore.getState().setActiveSession(sessionId)
  void deps.navigate({ to: '/sessions/$sessionId', params: { sessionId: String(sessionId) } })
}

async function cloneTargetNodeId(deps: SidebarSessionActionDeps, sessionId: SessionId) {
  const draft = useSessionStore.getState().draftBranch
  if (draft?.sessionId === sessionId) return draft.sourceNodeId
  // A Session that is not open has nothing loaded to fall back on, so a failed read of its
  // conversation is the clone's failure, not "no history".
  if (useChatStore.getState().activeSessionId !== sessionId) {
    const workspace = await api.getSessionWorkspace(sessionId)
    return workspace?.tree.session.id === sessionId ? workspace.activeNodeId : null
  }
  const loadedTree =
    deps.matchingActiveSessionTree?.session.id === sessionId ? deps.matchingActiveSessionTree : null
  return (
    (await resolveCurrentConversationNode(sessionId, deps.matchingActiveWorkspace ?? null)) ??
    loadedTree?.session.lastActiveNodeId ??
    null
  )
}

/**
 * Clones any listed Session, open or not: its current conversation is read from the Host. The Host
 * builds the copy's runtime from the Session's own model; the model named here is only validated,
 * so a Session whose model cannot run now can still be cloned.
 */
async function cloneSession(deps: SidebarSessionActionDeps, sessionId: SessionId) {
  const model = deps.selectedModel
  if (!model) {
    deps.showToast('Select a model before cloning.')
    return
  }
  await runSessionCopyOnce(sessionId, () => cloneSessionWithModel(deps, sessionId, model))
}

async function cloneSessionWithModel(
  deps: SidebarSessionActionDeps,
  sessionId: SessionId,
  model: SupportedModelId,
) {
  const activeAtStart = useChatStore.getState().activeSessionId
  try {
    const targetNodeId = await cloneTargetNodeId(deps, sessionId)
    // The head may have been re-read from the Host; do not move a user who went elsewhere.
    if (useChatStore.getState().activeSessionId !== activeAtStart) return
    if (!targetNodeId) {
      deps.showToast('No session history to clone.')
      return
    }
    const result = await api.cloneSessionToNew(
      sessionId,
      model,
      SessionNodeId(String(targetNodeId)),
    )
    if (result.cancelled) {
      deps.showToast('Session clone cancelled.')
      return
    }
    if (!result.session) {
      deps.showToast('Session clone did not return a session.')
      return
    }
    useChatStore.getState().upsertSession(result.session)
    activateClonedSession(deps, result.session.id)
    await Promise.all([
      deps.loadChatSessions(),
      deps.loadSessionTrees(),
      deps.refreshSessionWorkspace(result.session.id),
    ])
  } catch (error) {
    deps.showToast(sessionOperationFailureMessage('Failed to clone session', error))
  }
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
          clearComposerDraftForSession(sessionId)
          showArchiveSessionUndoToast(deps, sessionId, sessionTitle)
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
      void cloneSession(deps, sessionId)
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
          announceDeletionAftermath(deps, {
            keptChatFolders,
            keptWorktrees: keptWorktrees ?? [],
            otherNotice: savedNotes?.failure ? savedNotesKeptNotice(savedNotes.failure) : null,
          })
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
