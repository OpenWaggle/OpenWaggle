import type { SourceControlProviderId } from '@shared/types/git'

/** Provider-neutral vocabulary for a change request (GitHub and TanStack Source PR, GitLab MR). */
export interface ChangeRequestTerminology {
  /** Short label, e.g. "PR" or "MR". */
  readonly shortLabel: string
  /** Singular long name, e.g. "pull request" or "merge request". */
  readonly singular: string
  /** Plural long name, e.g. "pull requests". */
  readonly plural: string
  /** Human provider name, e.g. "GitHub". */
  readonly providerName: string
}

export const DEFAULT_CHANGE_REQUEST_TERMINOLOGY: ChangeRequestTerminology = {
  shortLabel: 'PR',
  singular: 'pull request',
  plural: 'pull requests',
  providerName: 'Git',
}

const GITHUB_TERMINOLOGY: ChangeRequestTerminology = {
  shortLabel: 'PR',
  singular: 'pull request',
  plural: 'pull requests',
  providerName: 'GitHub',
}

const GITLAB_TERMINOLOGY: ChangeRequestTerminology = {
  shortLabel: 'MR',
  singular: 'merge request',
  plural: 'merge requests',
  providerName: 'GitLab',
}

const TANSTACK_SOURCE_TERMINOLOGY: ChangeRequestTerminology = {
  shortLabel: 'PR',
  singular: 'pull request',
  plural: 'pull requests',
  providerName: 'TanStack Source',
}

const TERMINOLOGY: Readonly<Record<SourceControlProviderId, ChangeRequestTerminology>> = {
  github: GITHUB_TERMINOLOGY,
  gitlab: GITLAB_TERMINOLOGY,
  'tanstack-source': TANSTACK_SOURCE_TERMINOLOGY,
}

export function getChangeRequestTerminology(provider: SourceControlProviderId | null | undefined) {
  return provider ? TERMINOLOGY[provider] : DEFAULT_CHANGE_REQUEST_TERMINOLOGY
}

/** e.g. "Create PR" / "Create MR". */
export function formatCreateChangeRequest(provider: SourceControlProviderId | null | undefined) {
  return `Create ${getChangeRequestTerminology(provider).shortLabel}`
}

/** e.g. "View PR" / "View MR". */
export function formatViewChangeRequest(provider: SourceControlProviderId | null | undefined) {
  return `View ${getChangeRequestTerminology(provider).shortLabel}`
}

/** `#212`, or `!212` for a GitLab merge request, as each provider writes a request's number. */
export function changeRequestNumberText(provider: string | null | undefined, number: number) {
  return `${provider === 'gitlab' ? '!' : '#'}${String(number)}`
}

/**
 * Where a site's provider came from: `host` when the Host decided it (the Session's own
 * repository, Settings, detection), `address` when it was read off a link's address (a linked
 * request, a mention, a card). A caller that cannot tell holds an `address` one.
 */
export type SiteProviderOrigin = 'host' | 'address'

/**
 * The public hosts, each of which a link's address alone may name. A copy of
 * `PUBLIC_SOURCE_CONTROL_HOSTS`: reading that list splits `source-control` into one more chunk and
 * adds about 100 bytes to the first load (`renderer.initial.bytes`).
 */
const PUBLIC_HOSTS: Readonly<Partial<Record<string, SourceControlProviderId>>> = {
  'github.com': 'github',
  'gitlab.com': 'gitlab',
  'source.tanstack.com': 'tanstack-source',
}

/**
 * The site an address opens on, as "Open on …" and "Link to …" name it. A provider the Host
 * decided is named on any host. One read off an address is named on its public host only, as
 * its path shape alone does not make another host its provider's; GitHub is the exception, as
 * an address is read as GitHub's only on a host Settings call GitHub. With no provider, a public
 * host is named by its provider and any other by itself. Null when `url` is not an address.
 */
export function changeRequestSite(
  provider: SourceControlProviderId | null,
  url: string,
  origin: SiteProviderOrigin,
) {
  let host: string
  try {
    host = new URL(url).host
  } catch {
    return null
  }
  // A host comes from an address anyone can write: `constructor` is no public host.
  const publicHost = Object.hasOwn(PUBLIC_HOSTS, host) ? PUBLIC_HOSTS[host] : undefined
  const named =
    provider !== null && (origin === 'host' || provider === 'github' || publicHost === provider)
      ? provider
      : publicHost
  return named === undefined ? host : TERMINOLOGY[named].providerName
}
