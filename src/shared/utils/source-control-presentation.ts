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
