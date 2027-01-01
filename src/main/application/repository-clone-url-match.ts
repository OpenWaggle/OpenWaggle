import { normalizeCloneRepositoryIdentity } from '@shared/schemas/repository-clone'
import { sourceControlHostName } from '@shared/utils/change-request-url'
import type { ParsedCloneUrl } from '../services/git/repository-clone-url'
import type { ChangeRequestPageHost } from '../services/source-control/change-request-page-backend'

/*
 * Matching a parsed clone URL against the connected source-control hosts (#702 story 67). Only an
 * HTTPS URL on a connected host gets that host's provider credentials; everything else is plain git.
 */

/** The connected host a parsed URL points at, by web authority, or by hostname for SSH. */
export function matchConnectedHost(
  hosts: readonly ChangeRequestPageHost[],
  parsedUrl: ParsedCloneUrl,
) {
  const targetAuthority = parsedUrl.webAuthority.toLowerCase()
  const targetHost = parsedUrl.host.toLowerCase()
  return (
    hosts.find((entry) => entry.host.toLowerCase() === targetAuthority) ??
    (parsedUrl.transport === 'ssh'
      ? hosts.find((entry) => sourceControlHostName(entry.host).toLowerCase() === targetHost)
      : undefined) ??
    null
  )
}

/** The provider repository an HTTPS URL on a connected host names, or null (clone as plain git). */
export function providerRepositoryForUrl(
  parsedUrl: ParsedCloneUrl,
  matchedHost: ChangeRequestPageHost | null,
) {
  if (parsedUrl.transport !== 'https' || matchedHost === null || parsedUrl.owner === null) {
    return null
  }
  return normalizeCloneRepositoryIdentity({
    provider: matchedHost.provider,
    host: matchedHost.host,
    owner: parsedUrl.owner,
    repository: parsedUrl.repositoryName,
  })
}
