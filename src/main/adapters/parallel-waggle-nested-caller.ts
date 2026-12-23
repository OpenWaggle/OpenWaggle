import type { AgentAuthorizationMode } from '@shared/types/agent-authorization'
import type { LocalSessionCallerIdentity } from '@shared/types/local-session-profile'
import { SESSION_CAPABILITIES } from '@shared/types/session-capability'
import { localUserWithinLimits } from '../application/local-session-authority-limits'

/** The caller the Host's Parallel Waggle Sessions send nested commands as: the person's desktop. */
export const DESKTOP_CALLER = 'gui:local-user'

/**
 * The caller of a nested Session command. The Host acts as the person, held to the Authorization
 * ceiling of the caller the group runs for (ADR 0105): with `ask-for-approval` the Session the
 * lifecycle makes, and the Run a message starts, are held to it as they are for the same caller on
 * `hive launch`. Nothing else narrows the Host's own call, so a person's group is not held.
 */
export function nestedCaller(
  workingDirectory: string,
  ceiling: AgentAuthorizationMode | null | undefined,
) {
  const caller: LocalSessionCallerIdentity = { callerId: DESKTOP_CALLER, workingDirectory }
  return ceiling === 'ask-for-approval'
    ? localUserWithinLimits(caller, {
        capabilities: [...SESSION_CAPABILITIES],
        scope: { all: true },
        authorizationCeiling: ceiling,
      })
    : caller
}
