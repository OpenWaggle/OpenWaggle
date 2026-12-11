import type { SessionId } from '@shared/types/brand'
import type { UserRemovalKind } from './session-pop-out-removal'

/**
 * What the rest of the main process asks of the Session pop-out's controller
 * (`docs/specs/session-pop-out.md`): the archive and delete channels, the Host's deleted event and
 * notification clicks, and a quit that did not finish. The controller is built after the IPC handlers register (`index.ts`); until
 * then nothing is popped out, so nothing closes and nothing is focused.
 */
interface SessionPopOutAccess {
  readonly expectUserRemoval: (sessionId: SessionId, kind: UserRemovalKind) => void
  readonly settleUserRemoval: (sessionId: SessionId, kind: UserRemovalKind) => void
  readonly discardSession: (sessionId: SessionId, kind: UserRemovalKind) => Promise<unknown>
  readonly sessionDeleted: (sessionId: SessionId) => Promise<unknown>
  readonly focusSession: (sessionId: string) => boolean
  readonly quitCancelled: () => void
}

let access: SessionPopOutAccess | null = null

export function installSessionPopOutAccess(next: SessionPopOutAccess) {
  access = next
}

/** The user asked to archive or delete `sessionId` from a window; the Host has not answered. */
export function expectUserRemovalOfSessionPopOut(sessionId: SessionId, kind: UserRemovalKind) {
  access?.expectUserRemoval(sessionId, kind)
}

/** The Host refused the user's archive or delete, or could not be asked. */
export function settleUserRemovalOfSessionPopOut(sessionId: SessionId, kind: UserRemovalKind) {
  access?.settleUserRemoval(sessionId, kind)
}

/**
 * The user archived or deleted `sessionId` from a window: its pop-out closes and its drafts go
 * (decision 20).
 */
export function discardRemovedSessionPopOut(sessionId: SessionId, kind: UserRemovalKind) {
  void access?.discardSession(sessionId, kind)
}

/**
 * The Host reports `sessionId` deleted: its pop-out closes. Its drafts go when the user deleted it,
 * and are carried to the main window's New session when something else did.
 */
export function closeDeletedSessionPopOut(sessionId: SessionId) {
  void access?.sessionDeleted(sessionId)
}

/** Brings the pop-out forward when it shows `sessionId`, and says whether it did. */
export function focusPoppedOutSession(sessionId: string) {
  return access?.focusSession(sessionId) ?? false
}

/** The app's shutdown failed and it stays open (`app-quit-cleanup.ts`). */
export function sessionPopOutQuitCancelled() {
  access?.quitCancelled()
}
