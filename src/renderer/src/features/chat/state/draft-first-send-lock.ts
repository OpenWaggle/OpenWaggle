import { useChatStore } from './chat-store'
import { draftMaterializationGeneration } from './draft-session-materialization'

const CHAT_DRAFT_LOCK_KEY = '__chat__'
const activeDraftFirstSendLocks = new Set<string>()

function draftLockKey(projectPath: string | null) {
  return projectPath ?? CHAT_DRAFT_LOCK_KEY
}

/** Whether a first send is currently in flight for this draft (even when `draftSession` is null). */
export function isDraftFirstSendLocked(projectPath: string | null) {
  return activeDraftFirstSendLocks.has(draftLockKey(projectPath))
}

/**
 * Locks the draft's settings (`isMaterializing`) for its first send, before anything is awaited,
 * so no pick or concurrent second send can land between the moment the send reads the draft's
 * settings and the moment its Session exists and its first message is delivered.
 */
export function lockDraftForFirstSend(projectPath: string | null) {
  const lockKey = draftLockKey(projectPath)
  const acquiredKeyLock = !activeDraftFirstSendLocks.has(lockKey)
  if (acquiredKeyLock) activeDraftFirstSendLocks.add(lockKey)

  const state = useChatStore.getState()
  const draft = state.draftSession
  const shouldSetMaterializing =
    state.activeSessionId === null && draft?.projectPath === projectPath && !draft.isMaterializing
  const generation = draftMaterializationGeneration()
  if (shouldSetMaterializing && draft) {
    useChatStore.setState({ draftSession: { ...draft, isMaterializing: true } })
  }

  return () => {
    if (acquiredKeyLock) activeDraftFirstSendLocks.delete(lockKey)
    if (!shouldSetMaterializing || generation !== draftMaterializationGeneration()) return
    useChatStore.setState((current) => {
      if (
        current.draftSession?.projectPath !== projectPath ||
        !current.draftSession.isMaterializing
      ) {
        return {}
      }
      const { isMaterializing: _materializing, ...draftSession } = current.draftSession
      return { draftSession }
    })
  }
}
