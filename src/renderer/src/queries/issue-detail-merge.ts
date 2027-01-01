import type { IssueDetail } from '@shared/types/issue-tracker'

/**
 * A write's reply in place of the detail the page had read. The reply does not carry "Fixed by"
 * (the drivers read it in a second request of the detail read), so the page keeps what it had until
 * the refetch that follows the write answers.
 */
export function detailAfterWrite(cached: IssueDetail, written: IssueDetail) {
  if (written.fixedBy !== undefined || cached.fixedBy === undefined) return written
  const merged: IssueDetail = { ...written, fixedBy: cached.fixedBy }
  return merged
}
