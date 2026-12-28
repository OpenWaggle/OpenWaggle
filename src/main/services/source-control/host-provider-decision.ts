import {
  SOURCE_CONTROL_PROVIDER_IDS,
  type SourceControlProviderId,
} from '@shared/types/change-request'
import {
  publicSourceControlProvider,
  type SourceControlProviderSource,
} from '@shared/types/source-control'
import type { SourceControlCliHosts } from './cli-host-config'

type HostProviders = Readonly<Record<string, SourceControlProviderId>>

/** Everything OpenWaggle knows about hosts without contacting a server. */
export interface SourceControlHostSignals {
  readonly userChoices: HostProviders
  /** Only declarations the user approved for the Session's project. */
  readonly approvedDeclarations: HostProviders
  readonly cliHosts: SourceControlCliHosts
  /** Providers named by per-host `gh`, `glab` or `src` git credential helpers. */
  readonly credentialHelpers: HostProviders
  /** Providers learned earlier from a remote's change-request refs. */
  readonly detectedHosts: HostProviders
}

export interface SourceControlHostProviderDecision {
  readonly provider: SourceControlProviderId
  readonly source: SourceControlProviderSource
}

function decided(
  provider: SourceControlProviderId | undefined,
  source: SourceControlProviderSource,
) {
  const decision: SourceControlHostProviderDecision | null = provider ? { provider, source } : null
  return decision
}

/** The one provider whose CLI is configured for the host; none when no CLI is, or several are. */
function cliSignInProvider(host: string, cliHosts: SourceControlCliHosts) {
  const signedIn = SOURCE_CONTROL_PROVIDER_IDS.filter((provider) =>
    cliHosts[provider].some((entry) => entry.host === host),
  )
  return signedIn.length === 1 ? signedIn[0] : undefined
}

function hostNameProvider(host: string) {
  if (host.includes('github')) return 'github' as const
  if (host.includes('gitlab')) return 'gitlab' as const
  return undefined
}

function repositoryPathProvider(owner: string, hasAtOwnerPrefix: boolean) {
  if (owner.includes('/')) return 'gitlab' as const
  if (hasAtOwnerPrefix) return 'tanstack-source' as const
  return undefined
}

/**
 * Decide a host's provider from offline signals, in ADR 0048 order. A null result means the
 * caller may check the remote's refs and otherwise asks the user once. `owner` is the remote
 * path before the repository name; GitHub only ever has one segment there, while TanStack Source
 * prefixes a single owner segment with `@`.
 */
export function decideSourceControlHostProvider(
  host: string,
  owner: string,
  signals: SourceControlHostSignals,
  hasAtOwnerPrefix = false,
) {
  const decision: SourceControlHostProviderDecision | null =
    decided(signals.userChoices[host], 'user-choice') ??
    decided(signals.approvedDeclarations[host], 'project-declaration') ??
    decided(publicSourceControlProvider(host), 'public-host') ??
    decided(cliSignInProvider(host, signals.cliHosts), 'cli-sign-in') ??
    decided(signals.credentialHelpers[host], 'git-credential-helper') ??
    decided(repositoryPathProvider(owner, hasAtOwnerPrefix), 'repository-path') ??
    decided(hostNameProvider(host), 'host-name') ??
    decided(signals.detectedHosts[host], 'remote-refs')
  return decision
}
