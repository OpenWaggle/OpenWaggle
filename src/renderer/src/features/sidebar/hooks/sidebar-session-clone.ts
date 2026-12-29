import { type SessionId, SessionNodeId, type SupportedModelId } from '@shared/types/brand'
import type { SessionTree, SessionWorkspace } from '@shared/types/session'
import type { useNavigate } from '@tanstack/react-router'
import { resolveCurrentConversationNode } from '@/features/chat/lib'
import { useChatStore } from '@/features/chat/state'
import { buildPendingSessionDraftContextKey } from '@/features/composer/lib'
import { useComposerStore } from '@/features/composer/state'
import { useSessionStore } from '@/features/sessions/state'
import { api } from '@/shared/lib/ipc'

export interface SidebarSessionCloneDeps {
  readonly matchingActiveSessionTree: SessionTree | null
  readonly matchingActiveWorkspace: SessionWorkspace | null
  readonly selectedModel: SupportedModelId | undefined
  readonly navigate: ReturnType<typeof useNavigate>
  readonly showToast: (message: string) => void
  readonly formatFailure: (failed: string, error: unknown) => string
  readonly loadChatSessions: () => Promise<void>
  readonly loadSessionTrees: () => Promise<void>
  readonly refreshSessionWorkspace: (sessionId: SessionId) => Promise<void>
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

function activateClonedSession(deps: SidebarSessionCloneDeps, sessionId: SessionId) {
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

async function cloneTargetNodeId(deps: SidebarSessionCloneDeps, sessionId: SessionId) {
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

async function cloneSessionWithModel(
  deps: SidebarSessionCloneDeps,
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
    deps.showToast(deps.formatFailure('Failed to clone session', error))
  }
}

/**
 * Clones any listed Session, open or not: its current conversation is read from the Host. The Host
 * builds the copy's runtime from the Session's own model; the model named here is only validated,
 * so a Session whose model cannot run now can still be cloned.
 */
export async function cloneSidebarSession(deps: SidebarSessionCloneDeps, sessionId: SessionId) {
  const model = deps.selectedModel
  if (!model) {
    deps.showToast('Select a model before cloning.')
    return
  }
  await cloneSessionWithModel(deps, sessionId, model)
}
