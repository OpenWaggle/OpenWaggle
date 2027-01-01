import type { IssuePageList } from '@shared/types/issue-page'

/** A count of issues the hosts list, `capped` when it means "at least". */
export interface IssueFigure {
  readonly count: number
  readonly capped: boolean
}

/**
 * The issues a list answered, counted across the hosts that answered: a host that failed adds
 * nothing, and a host with more than its first page makes the count "at least".
 */
export function assignedIssuesFigure(list: IssuePageList) {
  let count = 0
  let capped = false
  for (const part of list.hosts) {
    if (!part.outcome.ok) continue
    count += part.outcome.value.items.length
    capped ||= part.outcome.value.nextCursor !== null
  }
  const figure: IssueFigure = { count, capped }
  return figure
}
