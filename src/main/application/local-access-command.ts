import type { LocalSessionCallerIdentity } from '@shared/types/local-session-profile'
import type { LocalSessionCommandPayload } from '@shared/types/local-session-protocol'
import * as Effect from 'effect/Effect'
import { authorizeLocalSessionCommand } from './local-session-command-authorization'
import { manageLocalSessionProfiles } from './local-session-profile-management'

/**
 * A `local-access-v1` command run inside the Session Host: the Local Session dispatcher runs one
 * that arrives on a connection through it, and `access-profiles:manage` runs one for Settings. The
 * Host UI operation calls this rather than the dispatcher, which would import itself through the
 * Host UI dispatcher.
 */
export function dispatchLocalAccessCommand(input: {
  readonly caller: LocalSessionCallerIdentity
  readonly payload: Extract<LocalSessionCommandPayload, { readonly contract: 'local-access-v1' }>
}) {
  return Effect.gen(function* () {
    yield* authorizeLocalSessionCommand(input)
    const response = yield* manageLocalSessionProfiles({
      caller: input.caller,
      request: input.payload.request,
      now: Date.now(),
    })
    return { contract: 'local-access-v1', response } as const
  })
}
