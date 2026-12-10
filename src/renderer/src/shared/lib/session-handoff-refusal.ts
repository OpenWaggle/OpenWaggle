import type { SessionControlMutationOutcome } from '@shared/types/session-control'

type RejectedOutcome = Extract<SessionControlMutationOutcome, { readonly effect: 'rejected' }>

/**
 * Why the Session Host refused to move a Session to another Workspace, for the person: the
 * sentence it wrote, such as the submodule that stopped the handoff and what to do, or its code
 * when it wrote none. The code alone told the person nothing.
 */
export function sessionHandoffRefusalMessage(outcome: RejectedOutcome) {
  return outcome.message ?? `The Session Host refused it (${outcome.code}).`
}
