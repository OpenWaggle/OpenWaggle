import type { SourceControlRepositoryIdentity } from '@shared/types/change-request'
import type { ChangeRequestCapabilities } from '@shared/types/change-request-driver'
import { getChangeRequestTerminology } from '@shared/utils/source-control-presentation'
import type { PullRequestToolEnv } from './pull-request-tool-context'
import { failed } from './pull-request-tool-result'

/** The words in an operation that become the host's own noun ("merge requests" on GitLab). */
const REQUESTS = 'change requests'

/**
 * Null when the provider's driver offers what a write needs, otherwise the failure that names the
 * host, its provider and what it cannot do, so the user is never asked to allow a write that
 * cannot happen. Without a driver the service answers the call itself.
 */
export async function unsupportedWrite(
  env: PullRequestToolEnv,
  repository: SourceControlRepositoryIdentity,
  offers: (capabilities: ChangeRequestCapabilities) => boolean,
  operation: string,
) {
  const capabilities = await env.service(async (service) => ({
    ok: true as const,
    value: service.capabilities(repository.provider),
  }))
  if (!capabilities.ok) return capabilities
  if (capabilities.value === null || offers(capabilities.value)) return null
  const terms = getChangeRequestTerminology(repository.provider)
  return failed(
    'unsupported',
    `OpenWaggle cannot ${operation.replaceAll(REQUESTS, terms.plural)} on ${repository.host}: ${terms.providerName} does not offer it.`,
  )
}
