import type { LocalSessionCallerIdentity } from '@shared/types/local-session-profile'
import { isLocalUserCallerId } from '@shared/utils/local-user-caller'

/**
 * Whether a caller may make a Chat: the person, or a Scheduled task acting for the person, which
 * runs as the local user held to the limits of the agent that created it, when those reach every
 * project. A client profile, a Session agent and any scope that names projects never make one, so
 * no schedule gives them a Chat (ADR 0076).
 */
export function makesChatForThePerson(caller: LocalSessionCallerIdentity) {
  const scope = caller.baseProfileScope ?? caller.profileAuthority?.scope
  return isLocalUserCallerId(caller.callerId) && (scope === undefined || scope.all === true)
}
