import { match } from '@openwaggle/ts-match'
import type { SourceControlRepositoryIdentity } from '@shared/types/change-request'
import { providerCredentialAccessHint } from '../../../services/source-control/provider-credential-hint'
import { driverFailure } from '../change-request-driver-support'
import type { SourceApiFailure } from './source-api-failure'

/*
 * TanStack Source failures as contract failures a person can act on: which credential the call
 * used and the remedy for where it came from (ADR 0098: a token saved in Settings, then
 * `SRC_TOKEN`, then the src CLI's sign-in). A refusal of access (403, 404) adds what GitHub's
 * does (`providerCredentialAccessHint`): the source, the account and how to use another. A write
 * whose answer was lost says its outcome is unknown, since Source may have applied it.
 */

export type SourceCredentialSource = 'settings' | 'environment' | 'cli'

/** The credential a call used, as failures name it. Never the token. */
export interface SourceCredentialUse {
  readonly host: string
  readonly source: SourceCredentialSource
  readonly account: string | null
  readonly environmentVariable?: string
  /** For a read on the src CLI's active account: the remembered account it stood in for. */
  readonly fellBackFrom?: string
}

const SETTINGS_PAGE = 'Settings > Connections > Source control'
const OUTCOME_UNKNOWN =
  'The outcome is not known: TanStack Source may have applied the change. Read the pull request again before you retry.'

function accountOf(use: SourceCredentialUse) {
  return use.account === null ? '' : ` (account ${use.account})`
}

function variableOf(use: SourceCredentialUse) {
  return use.environmentVariable ?? 'SRC_TOKEN'
}

/** One sentence naming the source and account a call used. */
export function usedCredential(use: SourceCredentialUse) {
  return match(use.source)
    .with('cli', () => `OpenWaggle used the src CLI's sign-in for ${use.host}${accountOf(use)}.`)
    .with(
      'settings',
      () => `OpenWaggle used the token saved in Settings for ${use.host}${accountOf(use)}.`,
    )
    .with(
      'environment',
      () =>
        `OpenWaggle used ${variableOf(use)} from the Session Host's environment for ${use.host}${accountOf(use)}.`,
    )
    .exhaustive()
}

/** Which credential an access refusal used, and how to change it. */
function accessHint(use: SourceCredentialUse) {
  return providerCredentialAccessHint({
    provider: 'tanstack-source',
    host: use.host,
    source: use.source,
    account: use.account,
    environmentVariable: use.source === 'environment' ? variableOf(use) : null,
    fellBackFrom: use.fellBackFrom ?? null,
  })
}

/** Source refused the token itself: the remedy depends on where the token came from. */
function refusedToken(use: SourceCredentialUse) {
  const message = match(use.source)
    .with(
      'cli',
      () =>
        `TanStack Source at ${use.host} did not accept the src CLI's sign-in${accountOf(use)}: it may have expired or been revoked. Run \`src auth login --web --hostname ${use.host}\` again, or save a token in ${SETTINGS_PAGE}.`,
    )
    .with(
      'settings',
      () =>
        `TanStack Source at ${use.host} did not accept the token saved in Settings${accountOf(use)}: it is unknown, revoked or expired. Replace or remove it in ${SETTINGS_PAGE}; it comes before SRC_TOKEN and the src CLI, so signing in with src changes nothing while it is saved.`,
    )
    .with(
      'environment',
      () =>
        `TanStack Source at ${use.host} did not accept ${variableOf(use)} from the Session Host's environment${accountOf(use)}: it is unknown, revoked or expired. It comes before the src CLI's sign-in, so change or unset ${variableOf(use)}.`,
    )
    .exhaustive()
  return driverFailure('not-authenticated', message)
}

/**
 * The contract failure for a failed call made with `use`. `write` says the call changes
 * something, so a lost or unreadable answer leaves its outcome unknown.
 */
export function sourceChangeRequestFailure(
  failure: SourceApiFailure,
  use: SourceCredentialUse,
  write: boolean,
) {
  const used = usedCredential(use)
  return match(failure.kind)
    .with('unauthenticated', () => refusedToken(use))
    .with('forbidden', () => driverFailure('forbidden', `${failure.message} ${accessHint(use)}`))
    .with('not-found', () => driverFailure('not-found', `${failure.message} ${accessHint(use)}`))
    .with('conflict', 'rejected', () => driverFailure('rejected', `${failure.message} ${used}`))
    .with('rate-limited', () =>
      driverFailure(
        'rate-limited',
        `${failure.message} ${used}`,
        failure.retryAt === null ? {} : { retryAt: failure.retryAt },
      ),
    )
    .with('aborted', () => driverFailure('cancelled', failure.message))
    .with('server', 'network', 'timeout', 'invalid-response', () =>
      driverFailure(
        'unknown',
        write ? `${failure.message} ${OUTCOME_UNKNOWN} ${used}` : `${failure.message} ${used}`,
      ),
    )
    .exhaustive()
}

/** The request does not exist in the repository (or the account cannot see it). */
export function pullRequestNotFound(repository: SourceControlRepositoryIdentity, number: number) {
  return driverFailure(
    'no-change-request',
    `Pull request #${number} does not exist in ${repository.owner}/${repository.repository} on TanStack Source, or the account cannot see it.`,
  )
}
