import type { SessionId } from '@shared/types/brand'

/**
 * Which Sessions this window's chat store may show (`docs/specs/session-pop-out.md`). A Session is
 * in the main window or in its pop-out, never in both: the main window refuses the popped-out
 * Session until it has taken it back, and a pop-out refuses every Session but its own and every new
 * session draft. A refused selection leaves the store untouched, so it neither reads the other
 * Session nor cancels a draft being created.
 */
export interface SessionSelectionGuard {
  readonly allowsSession: (sessionId: SessionId) => boolean
  readonly allowsDraft: boolean
  /**
   * Where a Session or a new session this window may not show goes instead: a Session pop-out
   * asks the main window to open it.
   */
  readonly handOff?: (request: SessionHandOff) => void
}

/** A Session or a new session another window is asked to open, as a fork or a project pick. */
export type SessionHandOff =
  | {
      readonly kind: 'open-session'
      readonly sessionId: SessionId
      /** The text the Session's composer starts with: a fork's drafted message. */
      readonly draftText?: string
    }
  | { readonly kind: 'new-session'; readonly projectPath: string | null }

let installed: SessionSelectionGuard | null = null

/** Installs this window's guard; the returned function removes it. */
export function installSessionSelectionGuard(guard: SessionSelectionGuard) {
  installed = guard
  return () => {
    if (installed === guard) installed = null
  }
}

/** Leaving every Session (`null`) is always allowed. */
export function sessionSelectionAllowed(sessionId: SessionId | null) {
  return sessionId === null || installed === null || installed.allowsSession(sessionId)
}

export function draftSessionAllowed() {
  return installed?.allowsDraft ?? true
}

/**
 * Opens `sessionId` in another window when this one may not show it, and says so: the caller then
 * leaves its composer and the saved open project alone. A fork or a clone made in a Session pop-out
 * opens in the main window with its drafted text (`docs/specs/session-pop-out.md`).
 */
export function handOffSession(sessionId: SessionId, draftText?: string) {
  if (installed === null || installed.allowsSession(sessionId) || !installed.handOff) return false
  installed.handOff({
    kind: 'open-session',
    sessionId,
    ...(draftText === undefined || draftText === '' ? {} : { draftText }),
  })
  return true
}

/** As `handOffSession`, for a new session in `projectPath` (`null`: a new Chat). */
export function handOffNewSession(projectPath: string | null) {
  if (installed === null || installed.allowsDraft || !installed.handOff) return false
  installed.handOff({ kind: 'new-session', projectPath })
  return true
}
