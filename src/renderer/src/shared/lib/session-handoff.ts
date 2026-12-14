import type { SessionId } from '@shared/types/brand'
import { SESSION_CONTROL_CONTRACT_VERSION } from '@shared/types/session-control'
import type { SessionHandoffWorkspaceSelection } from '@shared/types/session-organization'
import { api } from './ipc'

/**
 * Asks the Session Host to move a Session to another Workspace. Resolves with why it refused, for
 * the person: the sentence it wrote, such as the submodule that stopped the handoff and what to
 * do, or its code when it wrote none (the code alone told the person nothing). Null when it moved.
 * The composer's Workspace pick and the launch card's Work locally both hand off through it.
 */
export async function requestSessionHandoff(
  sessionId: SessionId,
  workspace: SessionHandoffWorkspaceSelection,
) {
  const requestId = crypto.randomUUID()
  const response = await api.mutateSessionControl({
    contractVersion: SESSION_CONTROL_CONTRACT_VERSION,
    requestId,
    idempotencyKey: requestId,
    command: { operation: 'handoff', sessionId, workspace },
  })
  const { outcome } = response
  if (outcome.effect !== 'rejected') return null
  return outcome.message ?? `The Session Host refused it (${outcome.code}).`
}
