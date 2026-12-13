import type { SessionOpenReveal } from '@shared/types/session-pop-out'

/** A reveal not taken by then is dropped, so a later visit to the Session opens nothing. */
const REVEAL_WAIT_MS = 15_000

let pending: {
  readonly sessionId: string
  readonly reveal: SessionOpenReveal
  readonly until: number
} | null = null

/**
 * The main window shows `reveal` once it has opened `sessionId`: a Session the pop-out gave back
 * for a panel or Terminal it cannot show (`docs/specs/session-pop-out.md`, decision 7). One at a
 * time; a newer one replaces it.
 */
export function revealWhenSessionOpens(sessionId: string, reveal: SessionOpenReveal) {
  pending = { sessionId, reveal, until: Date.now() + REVEAL_WAIT_MS }
}

/** The reveal waiting for `sessionId`, once; `null` when none or it waited too long. */
export function takeSessionOpenReveal(sessionId: string) {
  const waiting = pending
  if (waiting?.sessionId !== sessionId) return null
  pending = null
  return Date.now() <= waiting.until ? waiting.reveal : null
}
