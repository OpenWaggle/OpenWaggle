import type { ChangeRequestCheckStatus } from '@shared/types/change-request'
import type { ChangeRequestChecks } from '@shared/types/change-request-hosted'
import { describe, expect, it } from 'vitest'
import { headChecksFinished } from '../watch-checks'

/* Watch is off only when the Host would end a watch until checks finish at once. */

const HEAD = 'abc1234'

function listOf(statuses: readonly ChangeRequestCheckStatus[], headCommit: string | null = HEAD) {
  const checks: ChangeRequestChecks = {
    headCommit,
    state: 'failing',
    checks: statuses.map((status, index) => ({
      id: `c-${String(index)}`,
      name: `Check ${String(index)}`,
      status,
      url: null,
      required: true,
    })),
  }
  return checks
}

const failing = { headCommit: HEAD, checksState: 'failing' } as const
const passing = { headCommit: HEAD, checksState: 'passing' } as const

describe('headChecksFinished', () => {
  // Checked against `!checks.checks.some((check) => check.status === 'pending')` in
  // watch-checks.ts: a failing rollup with a check still running keeps the watch going.
  it('is not finished while a check of the head still runs, whatever the rollup says', () => {
    expect(headChecksFinished(failing, listOf(['failed', 'pending']))).toBe(false)
  })

  // Checked against the same line: with nothing pending, the Host ends the watch.
  it('is finished once every check of the head has finished', () => {
    expect(headChecksFinished(failing, listOf(['failed', 'passed']))).toBe(true)
  })

  // Checked against the same line: the Host counts an unknown check as not running.
  it('is finished when every check of the head is unknown', () => {
    expect(headChecksFinished(failing, listOf(['unknown', 'unknown']))).toBe(true)
  })

  // Checked against `checks.checks.length > 0` in watch-checks.ts: with no checks yet, the Host
  // waits for some.
  it('is not finished while the head has no checks', () => {
    expect(headChecksFinished(passing, listOf([]))).toBe(false)
  })

  // Checked against `return detail.checksState === 'passing'` in watch-checks.ts.
  it('falls back to a passing rollup alone while the list has not answered', () => {
    expect(headChecksFinished(passing, null)).toBe(true)
    expect(headChecksFinished(failing, null)).toBe(false)
  })

  // Checked against `checks.headCommit === detail.headCommit` in watch-checks.ts: a list for an
  // older head says nothing of this one's checks.
  it('falls back to the rollup when the list is for another head', () => {
    expect(headChecksFinished(failing, listOf(['failed'], 'old1234'))).toBe(false)
    expect(headChecksFinished(passing, listOf(['pending'], 'old1234'))).toBe(true)
  })
})
