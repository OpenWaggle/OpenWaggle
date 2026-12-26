import type { SourceControlProviderId } from '@shared/types/change-request'

/** `https://host/@owner/repo` from a TanStack Source request's address, or null. */
function tanstackRepositoryUrl(requestUrl: string) {
  return (
    /^(?<repository>.+\/@[^/]+\/[^/]+)\/pull\/\d+\/?$/u.exec(requestUrl)?.groups?.repository ?? null
  )
}

/**
 * A commit of a request on its host's site: inside the request where the host shows it there
 * (GitHub, GitLab), else the repository's commit page, as `src` links it on TanStack Source
 * (`/@owner/repo/commit/<sha>`). Null for a host whose address for it OpenWaggle does not know.
 */
export function commitUrl(
  requestUrl: string,
  provider: SourceControlProviderId | null,
  oid: string,
) {
  const base = requestUrl.replace(/\/+$/u, '')
  if (provider === 'github') return `${base}/commits/${oid}`
  if (provider === 'gitlab') return `${base}/diffs?commit_id=${oid}`
  if (provider === 'tanstack-source') {
    const repository = tanstackRepositoryUrl(base)
    return repository === null ? null : `${repository}/commit/${oid}`
  }
  return null
}
