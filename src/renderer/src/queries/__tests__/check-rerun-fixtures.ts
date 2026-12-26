import type { ChangeRequestOutcome } from '@shared/types/change-request-driver'
import type { ChangeRequestCheck, ChangeRequestChecks } from '@shared/types/change-request-hosted'
import { act } from '@testing-library/react'
import { vi } from 'vitest'

/* The checks a re-run test shows and reads (issue #702). */

export function check(id: string, status: ChangeRequestCheck['status'] = 'failed', name = 'test') {
  const row: ChangeRequestCheck = { id, name, status, url: `https://ci/${id}` }
  return row
}

export function checksRead(checks: readonly ChangeRequestCheck[], headCommit = 'abc') {
  const value: ChangeRequestChecks = { headCommit, state: 'failing', checks }
  return { section: 'checks', outcome: { ok: true, value } }
}

export function rows(outcome: ChangeRequestOutcome<ChangeRequestChecks> | null) {
  return outcome?.ok === true ? outcome.value.checks.map((row) => row.id) : null
}

/** Each shown row as `id status`, with the note a held row carries. */
export function shown(outcome: ChangeRequestOutcome<ChangeRequestChecks> | null) {
  if (outcome?.ok !== true) return outcome === null ? null : 'failed'
  return outcome.value.checks.map((row) =>
    [row.id, row.status, row.description].filter(Boolean).join(' '),
  )
}

/**
 * Whether the module forgot `url`'s re-run: a map entry of it holding a re-run (`held`) was
 * deleted. Other maps key by the address too (the refresh's fresh reads).
 */
export function watchForgetting(url: string) {
  const forgotten: string[] = []
  const remove = Map.prototype.delete
  const spy = vi.spyOn(Map.prototype, 'delete').mockImplementation(function (
    this: Map<unknown, unknown>,
    key: unknown,
  ) {
    const value = this.get(key)
    if (key === url && typeof value === 'object' && value !== null && 'held' in value) {
      forgotten.push(url)
    }
    return remove.call(this, key)
  })
  return {
    forgotten: () => forgotten.length > 0,
    stop: () => spy.mockRestore(),
  }
}

export async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
}
