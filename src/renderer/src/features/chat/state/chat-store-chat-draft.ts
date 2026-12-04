import type { SupportedModelId } from '@shared/types/llm'
import type { ThinkingLevel } from '@shared/types/settings'
import { useSessionStore } from '@/features/sessions/state'
import { api } from '@/shared/lib/ipc'
import { handleStoreError, toSessionId } from './chat-store-helpers'
import type { ChatState } from './chat-store-types'
import { draftMaterializationGeneration } from './draft-session-materialization'

type ChatSet = (partial: Partial<ChatState> | ((state: ChatState) => Partial<ChatState>)) => void
type ChatGet = () => ChatState

function requestChat(
  firstMessage: string,
  model: SupportedModelId | undefined,
  thinkingLevel: ThinkingLevel | undefined,
) {
  if (thinkingLevel) return api.createChat(firstMessage, model, thinkingLevel)
  if (model) return api.createChat(firstMessage, model)
  return api.createChat(firstMessage)
}

/**
 * Creates the open Chat draft's Chat, its folder named from `firstMessage` (ADR 0075), with the
 * model the draft shows, and opens it unless the user has moved on meanwhile.
 */
async function createChat(
  firstMessage: string,
  set: ChatSet,
  get: ChatGet,
  thinkingLevel?: ThinkingLevel,
) {
  const initial = get()
  const generation = draftMaterializationGeneration()
  const createsCurrentDraft =
    initial.activeSessionId === null && (initial.draftSession?.projectPath ?? null) === null
  const selectedModel = createsCurrentDraft ? initial.draftSession?.selectedModel : undefined
  try {
    const chat = await requestChat(firstMessage, selectedModel, thinkingLevel)
    get().upsertSession(chat)
    const shouldActivate =
      generation === draftMaterializationGeneration() &&
      get().activeSessionId === initial.activeSessionId
    if (!shouldActivate) {
      void useSessionStore.getState().loadSessions()
      return chat.id
    }
    set({ activeSessionId: chat.id, activeSession: chat, draftSession: null, error: null })
    void useSessionStore.getState().refreshSessionsAndTree(toSessionId(chat.id))
    return chat.id
  } catch (error) {
    handleStoreError(error, 'create chat', (message) => set({ error: message }))
    throw error
  }
}

export function createChatDraftActions(set: ChatSet, get: ChatGet) {
  return {
    startDraftChat: () => get().startDraftSession(null),
    createChat: (firstMessage: string, thinkingLevel?: ThinkingLevel) =>
      createChat(firstMessage, set, get, thinkingLevel),
  }
}
