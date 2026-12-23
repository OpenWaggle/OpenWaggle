import { match } from '@diegogbrisa/ts-match'
import type { SourceControlProviderId } from '@shared/types/change-request'
import {
  type ProviderCredentialSource,
  sourceControlCliForProvider,
} from '@shared/types/source-control'

/*
 * The words of every Provider credential refusal and failure (ADR 0098). Each is built from the
 * source, the account and the variable's name only, never from a token.
 */

const SETTINGS_PAGE = 'Settings > Connections > Source control'

const PROVIDER_NAMES = { github: 'GitHub', gitlab: 'GitLab' } as const satisfies Record<
  SourceControlProviderId,
  string
>

/** Which credential a request carried: everything a refusal may say about it. */
export interface ProviderCredentialUse {
  readonly provider: SourceControlProviderId
  readonly host: string
  readonly source: ProviderCredentialSource
  readonly account: string | null
  /** The variable an environment token came from. */
  readonly environmentVariable: string | null
  /** A read on the CLI's active account in place of this remembered one, which has no CLI token. */
  readonly fellBackFrom?: string | null
}

export function listed(names: readonly string[]) {
  if (names.length <= 1) return names.join('')
  return `${names.slice(0, -1).join(', ')} and ${names.at(-1) ?? ''}`
}

/**
 * Which credential a refused request carried and how to change it, for a failure a person or the
 * agent reads, in the spirit of T3 Code's `credentialAccessHint`. An environment token outranks the
 * account remembered for the repository, so its text says so.
 */
export function providerCredentialAccessHint(use: ProviderCredentialUse) {
  const cli = sourceControlCliForProvider(use.provider)
  const as = use.account === null ? '' : ` (account ${use.account})`
  return match(use.source)
    .with('cli', () => {
      const account =
        use.account === null ? `the active ${cli} account` : `the ${cli} account ${use.account}`
      const fellBack =
        use.fellBackFrom === null || use.fellBackFrom === undefined
          ? ''
          : ` The account picked for this repository, ${use.fellBackFrom}, has no ${cli} sign-in on this computer: sign it in with ${cli} to use it.`
      return `OpenWaggle used ${account} for ${use.host}.${fellBack} If another account can see it, pick that account in ${SETTINGS_PAGE}.`
    })
    .with(
      'settings',
      () =>
        `OpenWaggle used the token saved in Settings for ${use.host}${as}, which comes before any ${cli} account. If another account can see it, replace the token in ${SETTINGS_PAGE}.`,
    )
    .with('environment', () => {
      const variable = use.environmentVariable ?? 'a token variable'
      return `OpenWaggle used ${variable} from the Session Host's environment for ${use.host}${as}, which outranks the account picked for this repository in ${SETTINGS_PAGE}. If another account can see it, change or unset ${variable}.`
    })
    .exhaustive()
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
