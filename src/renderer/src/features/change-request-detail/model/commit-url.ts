import type { SourceControlProviderId } from '@shared/types/change-request'

/**
 * A commit of a request on its host's site, inside the request as the host shows it; null for a
 * host whose address for it OpenWaggle does not know.
 */
export function commitUrl(
  requestUrl: string,
  provider: SourceControlProviderId | null,
  oid: string,
) {
  const base = requestUrl.replace(/\/+$/u, '')
  if (provider === 'github') return `${base}/commits/${oid}`
  if (provider === 'gitlab') return `${base}/diffs?commit_id=${oid}`
  return null
}
