import type { SourceControlRepositoryIdentity } from '@shared/types/change-request'
import type { ChangeRequestCapabilities } from '@shared/types/change-request-driver'
import type { PullRequestToolEnv } from './pull-request-tool-context'
import { failed } from './pull-request-tool-result'

/**
 * Null when the provider's driver offers what a write needs, otherwise the failure that says it
 * does not, so the user is never asked to allow a write that cannot happen. Without a driver the
 * service answers the call itself.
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
  return failed(
    'unsupported',
    `OpenWaggle cannot ${operation} on ${repository.host}: its provider does not support it here.`,
  )
}
