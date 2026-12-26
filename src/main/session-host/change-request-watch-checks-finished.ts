import type { LinkedChangeRequestIdentity } from '@shared/types/linked-change-request'
import type { ChangeRequestService } from '../services/source-control/change-request-service'

type WatchedIdentity = Pick<LinkedChangeRequestIdentity, 'url'> & {
  readonly provider: NonNullable<LinkedChangeRequestIdentity['provider']>
  readonly host: string
  readonly owner: string
  readonly repository: string
  readonly number: number
}

/**
 * Whether a request's head checks have all finished, by the poller's rule for a watch until checks
 * finish (`finished` in domain/change-request-watch/watch-progress.ts): some checks, none pending.
 * Null when the host could not be read, so the watch starts and the poller decides.
 */
export function watchChecksFinished(reads: Pick<ChangeRequestService, 'checks'>) {
  return async (identity: WatchedIdentity) => {
    const { provider, host, owner, repository, number } = identity
    const read = await reads.checks({ repository: { provider, host, owner, repository }, number })
    if (!read.ok) return null
    const { checks, headCommit, branchCommit } = read.value
    // A push the host has not listed checks for yet: the new head's checks are still to run.
    if (branchCommit !== undefined && branchCommit !== null && branchCommit !== headCommit) {
      return false
    }
    return checks.length > 0 && !checks.some((check) => check.status === 'pending')
  }
}
