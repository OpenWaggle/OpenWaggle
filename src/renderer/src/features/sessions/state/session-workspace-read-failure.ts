import type { SessionId } from '@shared/types/brand'
import type { SessionWorkspace } from '@shared/types/session'
import { ipcErrorMessage } from '@/shared/lib/ipc-error-message'

/** A Session's failed workspace read, which a view of that Session shows (#547). */
export interface WorkspaceReadFailure {
  readonly sessionId: SessionId
  readonly message: string
}

/** The failure a landed read leaves: none, or "Session not found" when the Host knows no Session. */
export function landedReadFailure(sessionId: SessionId, workspace: SessionWorkspace | null) {
  return workspace ? null : { sessionId, message: 'Session not found' }
}

/** A rejected read's failure: the reason alone, without Electron's "Error invoking remote method". */
export function rejectedReadFailure(sessionId: SessionId, error: unknown) {
  const failure: WorkspaceReadFailure = {
    sessionId,
    message: ipcErrorMessage(error).trim() || 'The Host gave no reason',
  }
  return failure
}

/**
 * Whether the last workspace read was this Session's and left nothing shown: it failed, or found
 * no Session. A tree refresh then reads the workspace again, since a tree-only read would fill
 * `activeSessionTree` alone and leave a view of that Session on its failure for the whole visit.
 */
export function workspaceReadMissed(
  sessionId: SessionId,
  state: {
    readonly workspaceReadFailure: WorkspaceReadFailure | null
    readonly activeWorkspace: SessionWorkspace | null
  },
  lastReadSessionId: SessionId | undefined,
) {
  return (
    state.workspaceReadFailure?.sessionId === sessionId ||
    (lastReadSessionId === sessionId && state.activeWorkspace === null)
  )
}
