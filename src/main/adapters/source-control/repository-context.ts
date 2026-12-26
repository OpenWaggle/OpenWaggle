import type { SourceControlRepositoryIdentity } from '@shared/types/git'
import { repositoryWebPath } from '@shared/utils/change-request-url'

export interface RepositoryChangeRequestIdentity {
  readonly reference: string
  readonly url: string
}

function repositoryPath(repository: SourceControlRepositoryIdentity) {
  return repositoryWebPath(repository)
}

/** Where a request's number follows the repository's path; GitLab's paths keep their case. */
const REQUEST_PATHS = {
  github: { segment: '/pull/', foldsCase: true },
  gitlab: { segment: '/-/merge_requests/', foldsCase: false },
  // TanStack Source answers `@openwaggle/OPENWAGGLE` with `@OpenWaggle/OpenWaggle`, as GitHub does.
  'tanstack-source': { segment: '/pull/', foldsCase: true },
} as const satisfies Record<
  SourceControlRepositoryIdentity['provider'],
  { readonly segment: string; readonly foldsCase: boolean }
>

/** Explicit selector accepted by GitHub CLI's repository-scoped commands. */
export function githubRepositorySelector(repository: SourceControlRepositoryIdentity) {
  return `${repository.host}/${repository.owner}/${repository.repository}`
}

/** Explicit selector accepted by GitLab CLI, including self-hosted instances. */
export function gitlabRepositorySelector(repository: SourceControlRepositoryIdentity) {
  return `https://${repository.host}${repositoryPath(repository)}`
}

export function matchesRepositoryUrl(repository: SourceControlRepositoryIdentity, rawUrl: string) {
  try {
    const expected = new URL(`https://${repository.host}${repositoryPath(repository)}`)
    const actual = new URL(rawUrl)
    return (
      ['http:', 'https:'].includes(actual.protocol) &&
      actual.origin.toLowerCase() === expected.origin.toLowerCase() &&
      trimTrailingSlash(actual.pathname).toLowerCase() ===
        trimTrailingSlash(expected.pathname).toLowerCase()
    )
  } catch {
    return false
  }
}

function trimTrailingSlash(pathname: string) {
  return pathname.length > 1 ? pathname.replace(/\/+$/u, '') : pathname
}

/**
 * Verify and canonicalize a provider-returned PR/MR URL against the repository approved from Git.
 */
export function resolveRepositoryChangeRequestIdentity(
  repository: SourceControlRepositoryIdentity,
  rawUrl: string,
) {
  try {
    const expected = new URL(`https://${repository.host}${repositoryPath(repository)}`)
    const requested = new URL(rawUrl)
    if (!['http:', 'https:'].includes(requested.protocol)) return null
    if (requested.origin.toLowerCase() !== expected.origin.toLowerCase()) return null
    const expectedPath = trimTrailingSlash(expected.pathname)
    const requestedPath = trimTrailingSlash(requested.pathname)
    const { segment, foldsCase } = REQUEST_PATHS[repository.provider]
    const prefix = `${expectedPath}${segment}`
    const matchesPrefix = foldsCase
      ? requestedPath.toLowerCase().startsWith(prefix.toLowerCase())
      : requestedPath.startsWith(prefix)
    if (!matchesPrefix) return null
    const reference = requestedPath.slice(prefix.length)
    if (!/^\d+$/u.test(reference)) return null
    return { reference, url: `${expected.origin}${prefix}${reference}` }
  } catch {
    return null
  }
}

/**
 * Collapse a same-repository URL to its provider-local number before passing it to a CLI.
 * Branch names and already-local numeric references pass through unchanged.
 */
export function repositoryBoundChangeRequestReference(
  repository: SourceControlRepositoryIdentity,
  reference: string,
) {
  const trimmed = reference.trim()
  if (!trimmed) return null
  if (!/^[a-z][a-z0-9+.-]*:\/\//iu.test(trimmed)) return trimmed
  return resolveRepositoryChangeRequestIdentity(repository, trimmed)?.reference ?? null
}
