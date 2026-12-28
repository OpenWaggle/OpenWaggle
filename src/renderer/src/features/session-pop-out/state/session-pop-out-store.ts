import type { SessionId } from '@shared/types/brand'
import type { SessionPopOutState } from '@shared/types/session-pop-out'
import { create } from 'zustand'
import { api } from '@/shared/lib/ipc'
import { createRendererLogger } from '@/shared/lib/logger'

const logger = createRendererLogger('session-pop-out')

interface SessionPopOutStoreState {
  /** The popped-out Session, as the main process last announced it. */
  readonly poppedOutSessionId: SessionId | null
  /** Whether this window has read it yet; until then the guards ask the main process first. */
  readonly known: boolean
}

/**
 * Which Session is popped out (`docs/specs/session-pop-out.md`). The main process owns the answer;
 * each window keeps this copy of it, read when the window starts and kept current by the change
 * event.
 */
export const useSessionPopOutStore = create<SessionPopOutStoreState>(() => ({
  poppedOutSessionId: null,
  known: false,
}))

/** Takes the main process's answer, from its change event or a call that changed it. */
export function applySessionPopOutState(state: SessionPopOutState) {
  useSessionPopOutStore.setState({ poppedOutSessionId: state.sessionId, known: true })
}

let loading: Promise<void> | null = null

/**
 * Starts following which Session is popped out, once per window: listens for the change event,
 * then reads the current answer. An event that arrives while the read is under way is newer than
 * the read, so the read's answer is dropped then.
 */
export function loadSessionPopOutState() {
  loading ??= (() => {
    let changes = 0
    api.onSessionPopOutChanged((state) => {
      changes += 1
      applySessionPopOutState(state)
    })
    const changesBeforeRead = changes
    return api
      .getSessionPopOutState()
      .then((state) => {
        if (changes === changesBeforeRead) applySessionPopOutState(state)
      })
      .catch((error: unknown) => {
        logger.warn('Could not read which Session is popped out', { error: String(error) })
        useSessionPopOutStore.setState({ known: true })
      })
  })()
  return loading
}

/** The popped-out Session as this window knows it now, or `null`. */
export function poppedOutSessionId() {
  return useSessionPopOutStore.getState().poppedOutSessionId
}

/** Whether `sessionId` is the popped-out Session; the sidebar row reads "Popped out" then. */
export function useIsSessionPoppedOut(sessionId: SessionId | string | null) {
  return useSessionPopOutStore(
    (state) => sessionId !== null && state.poppedOutSessionId === sessionId,
  )
}

/** The popped-out Session and whether this window has received its state from main. */
export function usePoppedOutSessionState() {
  const poppedOutId = useSessionPopOutStore((state) => state.poppedOutSessionId)
  const known = useSessionPopOutStore((state) => state.known)
  return { poppedOutSessionId: poppedOutId, known }
}
