import type { ChangeRequestCapabilities } from '@shared/types/change-request-driver'
import type { ChangeRequestHostList } from '@shared/types/change-request-page'

/**
 * The field each host part of the Host's list will carry (#702, pull request 5, stage 2). Until it
 * does, the flags are unknown and the page offers everything, as before. Its name here is a
 * placeholder: the swap renames this one field.
 */
interface SentCapabilities {
  readonly capabilities?: ChangeRequestCapabilities
}

/**
 * One host part's capability flags (ADR 0098), or null when the list does not say. The provider id
 * never stands in for them.
 */
export function hostCapabilities(part: ChangeRequestHostList & SentCapabilities) {
  return part.capabilities ?? null
}
