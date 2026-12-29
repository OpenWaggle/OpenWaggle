import type { ChangeRequestCheckStatus } from '@shared/types/git'
import type { ChangeRequestCheck } from '@shared/types/change-request-hosted'
import { formatElapsed } from '@/shared/lib/format'
import { inspectorTime } from './change-request-time'

/* The Checks tab's groups, failed first, and what each row says about its timing. */

export type CheckGroupId = 'failed' | 'waiting' | 'running' | 'passed' | 'skipped'

const GROUP_ORDER: readonly CheckGroupId[] = ['failed', 'waiting', 'running', 'passed', 'skipped']

const GROUP_OF: Readonly<Record<ChangeRequestCheckStatus, CheckGroupId>> = {
  failed: 'failed',
  cancelled: 'failed',
  pending: 'running',
  passed: 'passed',
  skipped: 'skipped',
  unknown: 'skipped',
}

export function checkGroupOf(status: ChangeRequestCheckStatus) {
  return GROUP_OF[status]
}

/**
 * A check's group: a pending check that waits on a person (a workflow run's approval, an
 * environment's reviewer) is waiting, not running.
 */
export function checkGroupOfCheck(check: Pick<ChangeRequestCheck, 'status' | 'waitingOn'>) {
  const group: CheckGroupId =
    check.status === 'pending' && check.waitingOn !== undefined ? 'waiting' : GROUP_OF[check.status]
  return group
}

export const CHECK_GROUP_LABEL: Readonly<Record<CheckGroupId, string>> = {
  failed: 'Failed',
  waiting: 'Waiting for approval',
  running: 'Running',
  passed: 'Passed',
  skipped: 'Skipped',
}

export interface CheckGroup {
  readonly id: CheckGroupId
  readonly checks: readonly ChangeRequestCheck[]
}

/** Non-empty groups in order; required checks lead within a group, otherwise the host's order. */
export function groupChecks(checks: readonly ChangeRequestCheck[]) {
  return GROUP_ORDER.flatMap((id) => {
    const members = [...checks.filter((check) => checkGroupOfCheck(check) === id)].sort(
      (left, right) => Number(right.required === true) - Number(left.required === true),
    )
    const group: CheckGroup = { id, checks: members }
    return members.length > 0 ? [group] : []
  })
}

export function failedCheckCount(checks: readonly { readonly status: ChangeRequestCheckStatus }[]) {
  return checks.filter((check) => GROUP_OF[check.status] === 'failed').length
}

/** A cancelled or unknown check says so; the group names every other status. */
export function checkStatusNote(status: ChangeRequestCheckStatus) {
  if (status === 'cancelled') return 'Cancelled'
  if (status === 'unknown') return 'Unknown'
  return null
}

/** How long a finished check took, or when a running one started; null when the host gave no times. */
export function checkTiming(check: ChangeRequestCheck, now: number) {
  const started = check.startedAt === undefined ? Number.NaN : Date.parse(check.startedAt)
  const completed = check.completedAt === undefined ? Number.NaN : Date.parse(check.completedAt)
  if (Number.isFinite(started) && Number.isFinite(completed) && completed >= started) {
    return { label: formatElapsed(completed - started), title: inspectorTime(completed, now).title }
  }
  if (check.status === 'pending' && Number.isFinite(started)) {
    const time = inspectorTime(started, now)
    return { label: `Started ${time.label}`, title: time.title }
  }
  if (Number.isFinite(completed)) {
    const time = inspectorTime(completed, now)
    return { label: time.label, title: time.title }
  }
  return null
}
