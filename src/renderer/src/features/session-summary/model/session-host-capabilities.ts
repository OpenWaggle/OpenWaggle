import type { ChangeRequestCapabilities } from '@shared/types/change-request-driver'
import type { VcsStatus } from '@shared/types/git'

/**
 * The field the Host's status will carry (#702, pull request 5, stage 2). Until it does, the flags
 * are unknown and the Summary offers everything, as before. Its name here is a placeholder: the
 * swap renames this one field.
 */
interface SentCapabilities {
  readonly changeRequestCapabilities?: ChangeRequestCapabilities
}

/**
 * The capability flags (ADR 0098) of the host the Session's remote is on, or null when the status
 * does not say. The provider id never stands in for them.
 */
export function sessionHostCapabilities(status: (VcsStatus & SentCapabilities) | null) {
  return status?.changeRequestCapabilities ?? null
}
