import type { ChangeRequestDetail } from '@shared/types/change-request-hosted'

/**
 * The head branch as the host names it: a fork's branch with its owner (`octo-dev:dark-widgets`),
 * as GitHub writes it, when the detail says the head is in another repository and names its owner.
 */
export function headBranchLabel(
  detail: Pick<ChangeRequestDetail, 'headRef' | 'crossRepository' | 'headOwner'>,
) {
  const owner = detail.crossRepository === true ? (detail.headOwner ?? null) : null
  return owner === null ? detail.headRef : `${owner}:${detail.headRef}`
}
