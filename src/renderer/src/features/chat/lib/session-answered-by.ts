import type { SessionId, SupportedModelId } from '@shared/types/brand'
import type { SessionDetail } from '@shared/types/session'
import {
  isModelActionable,
  latestAnsweringModel,
  modelActionError,
  newestCatalogLoadSettled,
  useProviderStore,
} from '@/features/providers/state'
import { useChatStore } from '../state/chat-store'

/**
 * Why a Session cannot send on `model`, counting the fallback its Runs would take: a model the
 * catalog lacks runs on the model that answered the Session last.
 */
export function sessionModelActionError(
  session: SessionDetail | null,
  model: SupportedModelId | undefined,
) {
  return modelActionError(model, latestAnsweringModel(session?.messages ?? []))
}

/** Reads the catalog again, and waits for a newer load that replaces this one to settle. */
async function reloadProviderCatalog() {
  await useProviderStore.getState().loadProviderModels()
  await newestCatalogLoadSettled()
}

/**
 * sessionModelActionError for a send, which reads the catalog again before it refuses a model.
 * Nothing reloads the window's catalog until a setting changes, and the one loaded at startup can
 * show a provider signed out that Pi signed in a moment later (#603). A failed reload leaves the
 * catalog the window had, and the send is refused on it.
 */
export async function sessionModelSendError(
  session: SessionDetail | null,
  model: SupportedModelId | undefined,
) {
  const unavailable = sessionModelActionError(session, model)
  if (!unavailable || !model) return unavailable
  await reloadProviderCatalog()
  return sessionModelActionError(session, model)
}

function loadedSession(sessionId: SessionId) {
  const { sessionById, activeSession } = useChatStore.getState()
  return sessionById.get(sessionId) ?? (activeSession?.id === sessionId ? activeSession : null)
}

/**
 * Whether a Session can act on `model`: send, switch branches, navigate or compact. A fork or
 * clone runs no model of the renderer's, so it does not ask.
 * Like a send, each falls back on the Host to the model that answered last when `model` is gone.
 * Takes the Session itself, such as a detail just fetched, or its id to read the loaded one.
 */
export function isSessionModelActionable(
  session: SessionId | Pick<SessionDetail, 'messages'> | null | undefined,
  model: SupportedModelId | undefined,
): model is SupportedModelId {
  const detail = typeof session === 'string' ? loadedSession(session) : session
  return isModelActionable(model, latestAnsweringModel(detail?.messages ?? []))
}

/**
 * `model` when the Session can act on it, reading the catalog again once before refusing it, as a
 * send does (sessionModelSendError, #603); otherwise undefined.
 */
export async function sessionModelActionableAfterReload(
  session: SessionId | Pick<SessionDetail, 'messages'> | null | undefined,
  model: SupportedModelId | undefined,
) {
  if (isSessionModelActionable(session, model)) return model
  if (!model) return undefined
  await reloadProviderCatalog()
  return isSessionModelActionable(session, model) ? model : undefined
}
