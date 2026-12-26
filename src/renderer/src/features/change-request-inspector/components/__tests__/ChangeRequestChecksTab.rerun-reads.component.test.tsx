import type { ChangeRequestCheck } from '@shared/types/change-request-hosted'
import { act, fireEvent, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import { ChangeRequestChecksTab } from '../ChangeRequestChecksTab'
import { CONTEXT } from './conversation-write-fixtures'
import { answerReads, inspectorApi, pageDetail, resetInspectorApi } from './inspector-fixtures'

/*
 * The inspector's Checks tab re-runs through the same write as the Pull requests page, so it
 * reads the checks again after a re-run like the page's detail, and ends the hold at its 2
 * minutes even when no read comes (issue #702).
 */

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('./inspector-fixtures')).inspectorApi,
}))

const OLD_RUN: ChangeRequestCheck = { id: 'unit-1', name: 'Unit', status: 'failed', url: null }
const NEW_RUN: ChangeRequestCheck = { id: 'unit-2', name: 'Unit', status: 'pending', url: null }

// A re-run is kept per request for the module's life: each test re-runs on its own request.
let request = 0

function answerChecks(checks: readonly ChangeRequestCheck[]) {
  answerReads({
    checks: { ok: true, value: { headCommit: 'abc', state: 'failing', checks } },
    detail: pageDetail({ checks: true, rerunChecks: true }),
  })
}

function checkReads() {
  return inspectorApi.readChangeRequest.mock.calls.filter((call) => call[1] === 'checks').length
}

async function advance(ms: number) {
  await act(() => vi.advanceTimersByTimeAsync(ms))
}

/** Shows the tab with the old run and re-runs it; GitHub keeps listing the old run. */
async function rerunUnit() {
  request += 1
  answerChecks([OLD_RUN])
  renderWithQueryClient(
    <ChangeRequestChecksTab url={`https://github.com/o/r/pull/${request}`} context={CONTEXT} />,
  )
  await advance(0)
  fireEvent.click(screen.getByRole('button', { name: 'Re-run Unit' }))
  await advance(0)
  expect(screen.getByText('Re-running…')).toBeInTheDocument()
}

beforeEach(() => {
  vi.useFakeTimers()
  resetInspectorApi()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('the Checks tab after a re-run', () => {
  // Fails without `useCheckRerunReads(url)` in `useChangeRequestChecks`
  // (queries/change-request-reads.ts): the tab read once after the write and then waited.
  it('reads the checks again at 5 s and shows the new run', async () => {
    await rerunUnit()
    const reads = checkReads()

    answerChecks([NEW_RUN])
    await advance(6_000)

    expect(checkReads()).toBe(reads + 1)
    expect(screen.queryByText('Re-running…')).toBeNull()
    expect(screen.getByText('Unit')).toBeInTheDocument()
  })

  // Fails without the `endHold` timer in `useCheckRerunReads`
  // (queries/change-request-check-reruns.ts): the hold ended only at a read.
  it('ends the hold at 2 minutes with no read, showing the old run as last read', async () => {
    await rerunUnit()
    await advance(20_000)
    const reads = checkReads()
    expect(screen.getByText('Re-running…')).toBeInTheDocument()

    await advance(100_000)

    expect(checkReads()).toBe(reads)
    expect(screen.queryByText('Re-running…')).toBeNull()
    expect(screen.getByRole('button', { name: 'Re-run Unit' })).toBeInTheDocument()
  })
})
