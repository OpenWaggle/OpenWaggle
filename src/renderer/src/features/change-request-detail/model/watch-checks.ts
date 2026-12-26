import type { ChangeRequestChecks } from '@shared/types/change-request-hosted'
import type { ChangeRequestPageDetail } from '@shared/types/change-request-page'

/*
 * Whether the head's checks have finished, by the Host's rule for a watch until checks finish
 * (`finished` in `src/main/domain/change-request-watch/watch-progress.ts`): the head's checks list
 * is not empty and no check in it is pending. Once they have, the Host ends a new watch on its
 * first read with nothing to say, so Watch is off.
 *
 * The rollup alone cannot say it: a host says failing as soon as one check failed while others
 * still run, and a watch then keeps going to report the rest. So the page uses the checks list it
 * already reads, when that list is for the detail's head. Until then (not answered yet, failed, or
 * for another head) only a passing rollup counts as finished: a watch that ends at once is the
 * smaller harm than refusing one that would run.
 */
export function headChecksFinished(
  detail: Pick<ChangeRequestPageDetail['detail'], 'headCommit' | 'checksState'>,
  checks: ChangeRequestChecks | null,
) {
  if (checks !== null && detail.headCommit !== null && checks.headCommit === detail.headCommit) {
    return checks.checks.length > 0 && !checks.checks.some((check) => check.status === 'pending')
  }
  return detail.checksState === 'passing'
}
