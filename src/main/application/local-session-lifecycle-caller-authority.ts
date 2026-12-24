import type { LocalSessionCallerIdentity } from '@shared/types/local-session-profile'
import type { SessionCapability } from '@shared/types/session-capability'

/**
 * What the Session lifecycle is told of the caller of a launch, fork or spawn: its capabilities,
 * Authorization ceiling and scope, which the new Session stores (its capability restriction and
 * its authority snapshot). A caller without a profile authority (the person) tells it nothing.
 */
export function lifecycleCallerAuthority(
  caller: LocalSessionCallerIdentity,
  callerCapabilities: readonly SessionCapability[] | undefined,
) {
  const authority = caller.profileAuthority
  if (!authority || !callerCapabilities) return {}
  return {
    callerCapabilities,
    callerAuthorizationCeiling: authority.authorizationCeiling,
    callerAuthorityScope: caller.baseProfileScope ?? authority.scope,
  }
}
