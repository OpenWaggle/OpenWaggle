import type { SourceControlProviderId } from '@shared/types/change-request'
import type { ChangeRequestCreation } from '@shared/types/vcs'
import { changeRequestService } from './change-request-service-runtime'

/**
 * Whether a provider's host can create a request, and a draft one, as its driver says (ADR 0109),
 * for the Session Summary; null when OpenWaggle has no driver for it or its support did not load.
 * The remote VCS status asks while it looks the branch's request up through the same service.
 */
export async function changeRequestCreationFor(provider: SourceControlProviderId) {
  const outcome = await changeRequestService().use(async (service) => ({
    ok: true as const,
    value: service.capabilities(provider),
  }))
  if (!outcome.ok || outcome.value === null) return null
  const creation: ChangeRequestCreation = {
    create: outcome.value.create,
    draftRequests: outcome.value.draftRequests,
  }
  return creation
}
