import { match, matchBy } from '@diegogbrisa/ts-match'
import type { SourceControlRepositoryIdentity } from '@shared/types/change-request'
import type { ChangeRequestFailure } from '@shared/types/change-request-driver'
import { providerCredentialAccessHint } from '../../../services/source-control/provider-credential-text'
import type { GithubApiFailure } from '../github-api/github-api-failure'

/*
 * GitHub API failures as contract failures a person can act on. The client already wrote a
 * redacted sentence for each one; this adds what the driver knows: which credential it used, and
 * the remedy that fits its source. A token saved in Settings or set in the Host's environment
 * outranks the gh CLI (ADR 0098), so signing in with gh or picking another account fixes nothing
 * for those; only a gh sign-in gets the attention that offers it.
 */

/** Where the credential the driver used came from (ADR 0098). */
export type GithubCredentialSource = 'settings' | 'environment' | 'cli'

/** The credential a call used, as failures name it. Never the token. */
export interface GithubCredentialUse {
  readonly host: string
  readonly source: GithubCredentialSource
  readonly account: string | null
  /** The variable an environment token came from, such as `GH_TOKEN`, when the resolver said. */
  readonly environmentVariable?: string
  /** For a read on the gh account: the remembered account it stood in for, which gh has no token of. */
  readonly fellBackFrom?: string
}

/** The credential a call used, from what the resolver handed over. Never the token. */
export function githubCredentialUse(
  host: string,
  credential: Pick<
    GithubCredentialUse,
    'source' | 'account' | 'environmentVariable' | 'fellBackFrom'
  >,
) {
  const use: GithubCredentialUse = {
    host,
    source: credential.source,
    account: credential.account,
    ...(credential.environmentVariable === undefined
      ? {}
      : { environmentVariable: credential.environmentVariable }),
    ...(credential.fellBackFrom === undefined ? {} : { fellBackFrom: credential.fellBackFrom }),
  }
  return use
}

const SETTINGS_PAGE = 'Settings > Connections > Source control'

export function driverFailure(
  code: ChangeRequestFailure['code'],
  message: string,
  extra: Pick<ChangeRequestFailure, 'attention' | 'retryAt'> = {},
) {
  const failure: ChangeRequestFailure = { ok: false, code, message, ...extra }
  return failure
}

function variableOf(use: GithubCredentialUse) {
  return use.environmentVariable ?? 'a token variable'
}

function fellBackSentence(remembered: string) {
  return `The account picked for this repository, ${remembered}, has no gh sign-in on this computer.`
}

/** One sentence naming the source and account a call used. */
function usedCredential(use: GithubCredentialUse) {
  const as = use.account === null ? '' : ` (account ${use.account})`
  return match(use.source)
    .with('cli', () => {
      const used =
        use.account === null
          ? `OpenWaggle used the active gh account for ${use.host}.`
          : `OpenWaggle used the gh account ${use.account} for ${use.host}.`
      return use.fellBackFrom === undefined ? used : `${used} ${fellBackSentence(use.fellBackFrom)}`
    })
    .with('settings', () => `OpenWaggle used the token saved in Settings for ${use.host}${as}.`)
    .with(
      'environment',
      () =>
        `OpenWaggle used ${variableOf(use)} from the Session Host's environment for ${use.host}${as}.`,
    )
    .exhaustive()
}

function accessHint(use: GithubCredentialUse) {
  return providerCredentialAccessHint({
    provider: 'github',
    host: use.host,
    source: use.source,
    account: use.account,
    environmentVariable: use.environmentVariable ?? null,
    fellBackFrom: use.fellBackFrom ?? null,
  })
}

/** The account cannot see `repository` on its host. Only a gh sign-in is offered another account. */
export function repositoryNotVisible(
  use: GithubCredentialUse,
  repository: SourceControlRepositoryIdentity,
) {
  const name = `${repository.owner}/${repository.repository}`
  const message = `GitHub at ${use.host} has no repository ${name}, or the account cannot see it. ${accessHint(use)}`
  if (use.source !== 'cli') return driverFailure('not-found', message)
  return driverFailure('not-found', message, {
    attention: {
      kind: 'no-account-access',
      provider: 'github',
      host: use.host,
      cli: 'gh',
      repository: name,
      accounts: use.account === null ? [] : [use.account],
    },
  })
}

export function pullRequestNotFound(repository: SourceControlRepositoryIdentity, number: number) {
  return driverFailure(
    'no-change-request',
    `Pull request #${number} does not exist in ${repository.owner}/${repository.repository}.`,
  )
}

/** GitHub refused the token itself: the remedy depends on where the token came from. */
function refusedToken(message: string, use: GithubCredentialUse) {
  const as = use.account === null ? '' : ` (account ${use.account})`
  return match(use.source)
    .with('cli', () =>
      driverFailure('not-authenticated', `${message} ${usedCredential(use)}`, {
        attention: {
          kind: 'not-signed-in',
          provider: 'github',
          host: use.host,
          cli: 'gh',
          environmentTokenIgnored: false,
          ignoredTokenVariables: [],
        },
      }),
    )
    .with('settings', () =>
      driverFailure(
        'not-authenticated',
        `GitHub at ${use.host} did not accept the token saved in Settings${as}: it may have expired or been revoked. Replace or remove it in ${SETTINGS_PAGE}; it comes before any gh sign-in, so signing in with gh changes nothing while it is saved.`,
      ),
    )
    .with('environment', () => {
      const variable = variableOf(use)
      return driverFailure(
        'not-authenticated',
        `GitHub at ${use.host} did not accept ${variable} from the Session Host's environment${as}: it may have expired or been revoked. ${variable} outranks the account picked for this repository in ${SETTINGS_PAGE}, so signing in with gh or picking another account changes nothing: change or unset ${variable}.`,
      )
    })
    .exhaustive()
}

/** What a write's failure adds when GitHub may have applied it before the answer was lost. */
const OUTCOME_UNKNOWN =
  'The outcome is not known: GitHub may have applied the change. Read the pull request again before you retry.'

/**
 * The contract failure for a failed GitHub API call made with `use`. `write` says the call
 * changes something, so a lost or unreadable answer leaves its outcome unknown.
 */
export function githubChangeRequestFailure(
  failure: GithubApiFailure,
  use: GithubCredentialUse,
  write = false,
) {
  const used = usedCredential(use)
  return (
    matchBy(failure, 'kind')
      .with('unauthenticated', (value) => refusedToken(value.message, use))
      // The client's sentence already says SAML SSO (with the sign-on URL) or token lifetime.
      .with('forbidden', (value) => driverFailure('forbidden', `${value.message} ${used}`))
      .with('not-found', (value) => driverFailure('not-found', `${value.message} ${used}`))
      .with('rate-limited', (value) =>
        driverFailure(
          'rate-limited',
          `${value.message} ${used}`,
          value.retryAt === null ? {} : { retryAt: value.retryAt },
        ),
      )
      .with('secondary-rate-limit', (value) =>
        driverFailure('rate-limited', `${value.message} ${used}`, { retryAt: value.retryAt }),
      )
      .with('rejected', (value) => driverFailure('rejected', `${value.message} ${used}`))
      .with('aborted', (value) => driverFailure('cancelled', value.message))
      .with('network', 'timeout', 'server', 'invalid-response', (value) =>
        driverFailure(
          'unknown',
          write ? `${value.message} ${OUTCOME_UNKNOWN} ${used}` : `${value.message} ${used}`,
        ),
      )
      .exhaustive()
  )
}
