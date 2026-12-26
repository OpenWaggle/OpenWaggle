import { OWN_LOGIN_ENDED_MESSAGE, type UserLookupResult } from '@shared/domain/stale-session-host'
import { CliError } from './cli-error'

/**
 * Refuses a command that needs a working Session Host in a shell of an ended macOS login, where a
 * process cannot look up its user and a Host it started would be stale (ADR 0109). Checked before
 * anything else, an agent refusal included; returns the lookup for the stale check.
 */
export async function refuseEndedLogin(lookUp: () => Promise<UserLookupResult>) {
  const own = await lookUp()
  if (own === 'failed') throw new CliError('host_unavailable', OWN_LOGIN_ENDED_MESSAGE)
  return own
}
