import { match } from '@openwaggle/ts-match'
import type { SourceControlProviderId } from '@shared/types/change-request'
import {
  type ProviderCredentialSource,
  sourceControlCliForProvider,
} from '@shared/types/source-control'

/*
 * What an API driver says of the credential a refused request carried (ADR 0098). Only the
 * drivers read it, so it loads with them in the GitHub and TanStack Source modules and no startup
 * graph holds it. It repeats the page name of provider-credential-text.ts, which would otherwise
 * be a peer of both modules for one string.
 */

const SETTINGS_PAGE = 'Settings > Connections > Source control'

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
