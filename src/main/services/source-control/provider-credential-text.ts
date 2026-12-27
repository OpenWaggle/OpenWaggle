import {
  SOURCE_CONTROL_PROVIDER_NAMES,
  type SourceControlProviderId,
} from '@shared/types/change-request'
import { sourceControlCliForProvider } from '@shared/types/source-control'

/*
 * The words of every Provider credential refusal and failure (ADR 0098). Each is built from the
 * source, the account and the variable's name only, never from a token. What a driver adds to a
 * refused request is in provider-credential-hint.ts, which loads with the drivers.
 */

const SETTINGS_PAGE = 'Settings > Connections > Source control'

const PROVIDER_NAMES = SOURCE_CONTROL_PROVIDER_NAMES

export function listed(names: readonly string[]) {
  if (names.length <= 1) return names.join('')
  return `${names.slice(0, -1).join(', ')} and ${names.at(-1) ?? ''}`
}

export function invalidHostMessage() {
  return 'This remote does not name a host OpenWaggle can send a credential to.'
}

export function lookupFailedMessage(provider: SourceControlProviderId) {
  return `OpenWaggle could not look up a ${PROVIDER_NAMES[provider]} credential. Try again, or check ${SETTINGS_PAGE}.`
}

export function unresolvedProviderMessage(provider: SourceControlProviderId, host: string) {
  return `OpenWaggle does not look up ${PROVIDER_NAMES[provider]} credentials for ${host} yet.`
}

export function unreadableSavedTokenMessage(provider: SourceControlProviderId, host: string) {
  return `OpenWaggle could not open the ${PROVIDER_NAMES[provider]} token saved in Settings for ${host}. Save it again in ${SETTINGS_PAGE}.`
}

export interface ProviderCredentialMissing {
  readonly provider: SourceControlProviderId
  readonly host: string
  /** What the environment lacked, such as "GH_TOKEN and GITHUB_TOKEN are not set". */
  readonly environmentLack: string
}

export function cliMissingMessage(missing: ProviderCredentialMissing) {
  const name = PROVIDER_NAMES[missing.provider]
  const cli = sourceControlCliForProvider(missing.provider)
  const lack = missing.environmentLack
  return `No ${name} credential for ${missing.host}: no token is saved in Settings, ${lack}, and the ${cli} CLI is not installed. Save a token in ${SETTINGS_PAGE}, or install ${cli} and run \`${cli} auth login --hostname ${missing.host}\`.`
}

export function notSignedInMessage(
  missing: ProviderCredentialMissing,
  triedAccounts: readonly string[],
) {
  const name = PROVIDER_NAMES[missing.provider]
  const cli = sourceControlCliForProvider(missing.provider)
  const lack = missing.environmentLack
  const accounts =
    triedAccounts.length === 0
      ? `${cli} has no sign-in for it`
      : `${cli} gave no token for ${triedAccounts.length === 1 ? 'the account' : 'the accounts'} ${listed(triedAccounts)}`
  return `No ${name} credential for ${missing.host}: no token is saved in Settings, ${lack}, and ${accounts}. Run \`${cli} auth login --hostname ${missing.host}\`, or save a token in ${SETTINGS_PAGE}.`
}
