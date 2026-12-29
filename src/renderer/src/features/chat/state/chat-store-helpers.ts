import { SessionId } from '@shared/types/brand'
import type { SessionDetail, SessionSummary } from '@shared/types/session'
import { useSessionStore } from '@/features/sessions/state'
import type { ChatState } from './chat-store-types'
import { recordDraftMaterialization } from './draft-session-materialization'
import { createRendererLogger } from '@/shared/lib/logger'

const logger = createRendererLogger('chat-store')

export function toSessionId(id: SessionId) {
  return SessionId(String(id))
}

export function isSameSessionId(left: SessionId | null, right: SessionId) {
  return left !== null && String(left) === String(right)
}

export function refreshSessionStoreForSession(
  sessionId: SessionId,
  activeSessionId: SessionId | null,
) {
  const sessionStore = useSessionStore.getState()
  if (isSameSessionId(activeSessionId, sessionId)) {
    void sessionStore.refreshSessionsAndTree(toSessionId(sessionId))
    return
  }

  void sessionStore.loadSessions()
}

export function handleStoreError(
  err: unknown,
  action: string,
  setError: (message: string) => void,
) {
  const message = err instanceof Error ? err.message : String(err)
  logger.error(`Failed to ${action}`, { message })
  setError(`Failed to ${action}: ${message}`)
}

export function toSummary(session: SessionDetail) {
  const summary: SessionSummary = {
    id: session.id,
    title: session.title,
    projectPath: session.projectPath,
    // A long Session's detail holds only its newest messages (ADR 0036); count them all.
    messageCount: session.messagesWindow?.pathLength ?? session.messages.length,
    ...(session.archived === undefined ? {} : { archived: session.archived }),
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
  }
  return summary
}

function shouldShowSummary(summary: SessionSummary) {
  return summary.title !== 'New session' || (summary.messageCount ?? 0) > 0
}

export function mergeSummary(summaries: readonly SessionSummary[], summary: SessionSummary) {
  const existingIndex = summaries.findIndex((item) => item.id === summary.id)
  if (!shouldShowSummary(summary)) {
    return existingIndex === -1
      ? [...summaries]
      : summaries.filter((item) => item.id !== summary.id)
  }

  if (existingIndex === -1) {
    return [summary, ...summaries]
  }

  return summaries.map((item) => (item.id === summary.id ? summary : item))
}

export function removeSummary(summaries: readonly SessionSummary[], id: SessionId) {
  return summaries.filter((summary) => summary.id !== id)
}

export function clearDraftMaterializing(
  set: (partial: Partial<ChatState> | ((state: ChatState) => Partial<ChatState>)) => void,
  projectPath: string,
) {
  set((state) => {
    if (state.draftSession?.projectPath !== projectPath) return {}
    const { isMaterializing: _materializing, ...draftSession } = state.draftSession
    return { draftSession }
  })
}

export function finishCreatedSession(
  set: (partial: Partial<ChatState> | ((state: ChatState) => Partial<ChatState>)) => void,
  get: () => ChatState,
  session: SessionDetail,
  input: {
    readonly projectPath: string
    readonly createsCurrentDraft: boolean
    readonly shouldActivate: boolean
    readonly stayInBackground: boolean
    readonly generation: number
  },
) {
  if (input.createsCurrentDraft && input.shouldActivate) {
    recordDraftMaterialization(input.projectPath, session.id, input.generation)
  }
  get().upsertSession(session)
  if (!input.shouldActivate) {
    if (input.stayInBackground && input.createsCurrentDraft) {
      clearDraftMaterializing(set, input.projectPath)
    }
    void useSessionStore.getState().loadSessions()
    return
  }
  set({
    activeSessionId: session.id,
    activeSession: session,
    draftSession: null,
    missingSessionIds: new Set(
      [...get().missingSessionIds].filter((missingId) => missingId !== session.id),
    ),
    error: null,
  })
  void useSessionStore.getState().refreshSessionsAndTree(toSessionId(session.id))
}
