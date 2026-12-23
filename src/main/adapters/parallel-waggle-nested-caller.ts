import type { LocalSessionCallerIdentity } from '@shared/types/local-session-profile'
import { SESSION_CAPABILITIES, type SessionCapability } from '@shared/types/session-capability'
import { localUserWithinLimits } from '../application/local-session-authority-limits'
import type { ParallelWaggleCeilingInput } from '../ports/parallel-waggle-sessions'

/** The caller the Host's Parallel Waggle Sessions send nested commands as: the person's desktop. */
export const DESKTOP_CALLER = 'gui:local-user'

/** What a nested command is held to: the group's ceiling, and the authority of its callers. */
export type NestedCallerHold = ParallelWaggleCeilingInput

/**
 * The caller of a nested Session command. The Host acts as the person, held to what the caller the
 * group runs for would be held to on `hive launch` (ADR 0106): its capabilities, its scope and
 * its Authorization ceiling, so the Session the lifecycle makes stores the same scope and
 * capabilities and a Run it starts is clamped the same. Nothing else narrows the Host's own call,
 * so the person's own group is not held.
 *
 * `acting: 'message'` adds `sessions:message`: a restart (Retry, the release of an Attempt its
 * Workspace setup held, the first message of an Ask fork) sends a Session its own group made its
 * prompt, which a caller allowed to create and start Sessions may do, but a plain message is a
 * capability that caller may not hold. A launch, the sweep's relaunch included, adds nothing.
 */
export function nestedCaller(
  workingDirectory: string,
  hold: NestedCallerHold,
  acting: 'create' | 'message' = 'create',
) {
  const { authority } = hold
  // A caller with an authority works where it did when the group started, so the lifecycle moves
  // the roots of its scope to the new Session as it does for `hive launch`.
  const caller: LocalSessionCallerIdentity = {
    callerId: DESKTOP_CALLER,
    workingDirectory: authority?.workingDirectory ?? workingDirectory,
  }
  if (authority) {
    const capabilities: readonly SessionCapability[] =
      acting === 'message' && !authority.capabilities.includes('sessions:message')
        ? [...authority.capabilities, 'sessions:message']
        : authority.capabilities
    return localUserWithinLimits(caller, {
      capabilities: [...capabilities],
      scope: authority.scope,
      authorizationCeiling: hold.authorizationCeiling ?? 'yolo',
    })
  }
  // A group held to a ceiling alone (no authority was recorded for the caller).
  return hold.authorizationCeiling === 'ask-for-approval'
    ? localUserWithinLimits(caller, {
        capabilities: [...SESSION_CAPABILITIES],
        scope: { all: true },
        authorizationCeiling: hold.authorizationCeiling,
      })
    : caller
}
