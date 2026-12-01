import type { SessionId } from '@shared/types/brand'
import type { SessionWorkspace } from '@shared/types/session'
import { ipcErrorMessage } from '@/shared/lib/ipc-error-message'
import { restoreTranscriptWindow } from '../lib/session-workspace-window'

/** A Session's failed workspace read, which a view of that Session shows (#547). */
export interface WorkspaceReadFailure {
  readonly sessionId: SessionId
  readonly message: string
}

/** The failure a landed read leaves: none, or "Session not found" when the Host knows no Session. */
export function landedReadFailure(sessionId: SessionId, workspace: SessionWorkspace | null) {
  return workspace ? null : { sessionId, message: 'Session not found' }
}

/**
 * A read whose transcript window could not be restored even from an uncached reply. It still
 * clears the shown workspace, as before, but says why rather than reading as a missing Session.
 */
export class TranscriptWindowUnrestorable extends Error {
  constructor() {
    super('Could not restore the transcript window')
    this.name = 'TranscriptWindowUnrestorable'
  }
}

/** An uncached reply, restored; one that still cannot be is `TranscriptWindowUnrestorable`. */
export function restoredFreshRead(sessionId: SessionId, fresh: SessionWorkspace | null) {
  if (!fresh) return null
  const restored = restoreTranscriptWindow(sessionId, fresh)
  if (!restored) throw new TranscriptWindowUnrestorable()
  return restored
}

/**
 * The store change a rejected read makes: its failure, the reason alone without Electron's
 * "Error invoking remote method" prefix. An unrestorable window also clears the shown workspace.
 */
export function rejectedReadState(sessionId: SessionId, error: unknown) {
  const failure: WorkspaceReadFailure = {
    sessionId,
    message: ipcErrorMessage(error).trim() || 'The Host gave no reason',
  }
  return error instanceof TranscriptWindowUnrestorable
    ? { activeWorkspace: null, activeSessionTree: null, workspaceReadFailure: failure }
    : { workspaceReadFailure: failure }
}

/** No Session shown (a new chat): nothing of the last one, its read failure included, stays. */
export const NO_SESSION_SHOWN = {
  activeSessionTree: null,
  activeWorkspace: null,
  workspaceReadFailure: null,
}

/**
 * Whether a tree refresh of a Session reads its whole workspace again: its last read failed and it
 * is still the Session the view reads (#547). Retry or a Host event then recovers the view, while
 * a Session the view has left keeps the tree-only read, which never replaces the shown workspace.
 */
export function viewReadFailed(
  sessionId: SessionId,
  failure: WorkspaceReadFailure | null,
  lastRead: { readonly sessionId: SessionId } | null,
) {
  return failure?.sessionId === sessionId && lastRead?.sessionId === sessionId
}
