import type { ChangeRequestOutcome } from '@shared/types/change-request-driver'
import type { ChangeRequestCheck, ChangeRequestChecks } from '@shared/types/change-request-hosted'
import { act } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderHookWithQueryClient } from '@/test-utils/query-test-utils'
import { useChangeRequestDetailChecks } from '../change-request-page-sections'
import { useChangeRequestWrite } from '../change-request-page-writes'
import { useChangeRequestChecks } from '../change-request-reads'

/* A re-run check keeps its row until GitHub lists its new run (issue #702). */

const mocks = vi.hoisted(() => ({
  readChangeRequest: vi.fn(),
  writeChangeRequest: vi.fn(),
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    readChangeRequest: mocks.readChangeRequest,
    writeChangeRequest: mocks.writeChangeRequest,
    onSessionHostEvent: () => () => undefined,
    onSessionHostResyncRequired: () => () => undefined,
  }),
}))

const URL = 'https://github.com/o/r/pull/12'

function check(id: string, status: ChangeRequestCheck['status'] = 'failed') {
  const row: ChangeRequestCheck = { id, name: 'test', status, url: null }
  return row
}

function checksRead(checks: readonly ChangeRequestCheck[]) {
  const value: ChangeRequestChecks = { headCommit: 'abc', state: 'failing', checks }
  return { section: 'checks', outcome: { ok: true, value } }
}

function rows(outcome: ChangeRequestOutcome<ChangeRequestChecks> | null) {
  return outcome?.ok === true ? outcome.value.checks.map((row) => row.id) : null
}

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
}

function renderDetail() {
  return renderHookWithQueryClient(() => ({
    checks: useChangeRequestDetailChecks(URL),
    write: useChangeRequestWrite(URL),
  }))
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers()
  mocks.writeChangeRequest.mockResolvedValue({ status: 'done', detail: null })
})

afterEach(() => {
  vi.useRealTimers()
})

describe('a re-run check', () => {
  it('keeps its row until a read lists its new run, reading again at 5 s and 15 s', async () => {
    mocks.readChangeRequest.mockResolvedValueOnce(checksRead([check('run-1')]))
    const { result, unmount } = renderDetail()
    await advance(0)
    expect(rows(result.current.checks.outcome)).toEqual(['run-1'])
    // GitHub has not listed the new run yet.
    mocks.readChangeRequest.mockResolvedValue(checksRead([]))

    await act(() => result.current.write.write({ action: 'rerun-checks', checkIds: ['run-1'] }))
    expect(mocks.readChangeRequest).toHaveBeenCalledTimes(2)
    expect(rows(result.current.checks.outcome)).toEqual(['run-1'])

    await advance(5_000)
    expect(mocks.readChangeRequest).toHaveBeenCalledTimes(3)
    expect(rows(result.current.checks.outcome)).toEqual(['run-1'])

    mocks.readChangeRequest.mockResolvedValue(checksRead([check('run-2', 'pending')]))
    await advance(11_000)
    expect(mocks.readChangeRequest).toHaveBeenCalledTimes(4)
    expect(rows(result.current.checks.outcome)).toEqual(['run-2'])
    // The read after the write goes through the Host's cache, which the write dropped; the
    // read after it filled it for 10 s, so both timed reads ask past it.
    expect(mocks.readChangeRequest.mock.calls.map((call) => call[2])).toEqual([
      undefined,
      undefined,
      { fresh: true },
      { fresh: true },
    ])

    // No timer is left: nothing reads until the minute's poll.
    await advance(29_000)
    expect(mocks.readChangeRequest).toHaveBeenCalledTimes(4)
    unmount()
  })

  it('cancels the reads when the detail closes, though the inspector still shows the checks', async () => {
    mocks.readChangeRequest.mockResolvedValue(checksRead([check('run-1')]))
    const detail = renderDetail()
    const inspector = renderHookWithQueryClient(() => useChangeRequestChecks(URL), {
      client: detail.client,
    })
    await advance(0)
    await act(() =>
      detail.result.current.write.write({ action: 'rerun-checks', checkIds: ['run-1'] }),
    )
    const reads = mocks.readChangeRequest.mock.calls.length

    detail.unmount()
    await advance(20_000)

    expect(mocks.readChangeRequest).toHaveBeenCalledTimes(reads)
    inspector.unmount()
  })
})
