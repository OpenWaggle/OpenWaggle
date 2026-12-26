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

function check(id: string, status: ChangeRequestCheck['status'] = 'failed', name = 'test') {
  const row: ChangeRequestCheck = { id, name, status, url: `https://ci/${id}` }
  return row
}

function checksRead(checks: readonly ChangeRequestCheck[], headCommit = 'abc') {
  const value: ChangeRequestChecks = { headCommit, state: 'failing', checks }
  return { section: 'checks', outcome: { ok: true, value } }
}

function rows(outcome: ChangeRequestOutcome<ChangeRequestChecks> | null) {
  return outcome?.ok === true ? outcome.value.checks.map((row) => row.id) : null
}

/** Each shown row as `id status`, with the note a held row carries. */
function shown(outcome: ChangeRequestOutcome<ChangeRequestChecks> | null) {
  if (outcome?.ok !== true) return outcome === null ? null : 'failed'
  return outcome.value.checks.map((row) =>
    [row.id, row.status, row.description].filter(Boolean).join(' '),
  )
}

/**
 * Whether the module forgot `url`'s re-run: a map entry of it holding a re-run (`held`) was
 * deleted. Other maps key by the address too (the refresh's fresh reads).
 */
function watchForgetting(url: string) {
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

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
}

function renderDetail(url = URL) {
  return renderHookWithQueryClient(() => ({
    checks: useChangeRequestDetailChecks(url),
    write: useChangeRequestWrite(url),
  }))
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers()
  mocks.writeChangeRequest.mockResolvedValue({ status: 'done', detail: null })
})

afterEach(() => {
  vi.useRealTimers()
  // A failed expectation skips a test's own `stop`.
  vi.restoreAllMocks()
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

  // Fails without the `readsMade` check in `useCheckRerunReads`
  // (change-request-check-reruns.ts): the detail and the inspector each read at 5 s and 15 s.
  it('reads once at 5 s and 15 s while the detail and the inspector both show the checks', async () => {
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

    await advance(20_000)

    expect(mocks.readChangeRequest).toHaveBeenCalledTimes(reads + 2)
    detail.unmount()
    inspector.unmount()
  })

  it('keeps reading while the inspector shows the checks, and stops when it closes too', async () => {
    mocks.readChangeRequest.mockResolvedValue(checksRead([check('run-1')]))
    const detail = renderDetail(`${URL}0`)
    const inspector = renderHookWithQueryClient(() => useChangeRequestChecks(`${URL}0`), {
      client: detail.client,
    })
    await advance(0)
    await act(() =>
      detail.result.current.write.write({ action: 'rerun-checks', checkIds: ['run-1'] }),
    )
    const reads = mocks.readChangeRequest.mock.calls.length

    detail.unmount()
    await advance(6_000)
    expect(mocks.readChangeRequest).toHaveBeenCalledTimes(reads + 1)

    inspector.unmount()
    await advance(20_000)
    expect(mocks.readChangeRequest).toHaveBeenCalledTimes(reads + 1)
  })
})

describe('the hold of a re-run check', () => {
  // A re-run is kept per request for the module's life: each test re-runs on its own request.
  let request = 100

  /** Shows `before`, re-runs `ids`, and answers the read after the write with `after`. */
  async function rerun(before: readonly ChangeRequestCheck[], ids: string[], after: unknown) {
    mocks.readChangeRequest.mockResolvedValueOnce(checksRead(before))
    request += 1
    const detail = renderDetail(`https://github.com/o/r/pull/${request}`)
    await advance(0)
    mocks.readChangeRequest.mockResolvedValue(after)
    await act(() => detail.result.current.write.write({ action: 'rerun-checks', checkIds: ids }))
    await advance(0)
    return detail
  }

  it('holds the row as waiting while the read still lists the old run', async () => {
    const { result, unmount } = await rerun(
      [check('run-1')],
      ['run-1'],
      checksRead([check('run-1')]),
    )

    expect(shown(result.current.checks.outcome)).toEqual(['run-1 pending Re-running…'])
    const outcome = result.current.checks.outcome
    expect(outcome?.ok === true && outcome.value.checks[0]?.url).toBeNull()
    expect(outcome?.ok === true && outcome.value.state).toBe('pending')
    unmount()
  })

  it('ends when the head changes, answering the new head as read', async () => {
    const { result, unmount } = await rerun([check('run-1')], ['run-1'], checksRead([]))
    expect(shown(result.current.checks.outcome)).toEqual(['run-1 pending Re-running…'])

    mocks.readChangeRequest.mockResolvedValue(
      checksRead([check('lint-9', 'pending', 'lint')], 'def'),
    )
    await advance(6_000)
    expect(shown(result.current.checks.outcome)).toEqual(['lint-9 pending'])

    // The hold is over: the old head's read is not held again.
    mocks.readChangeRequest.mockResolvedValue(checksRead([]))
    await advance(10_000)
    expect(shown(result.current.checks.outcome)).toEqual([])
    unmount()
  })

  it('is not ended by another check of the same name', async () => {
    const sibling = check('b-1', 'passed')
    const { result, unmount } = await rerun([check('a-1'), sibling], ['a-1'], checksRead([sibling]))
    expect(shown(result.current.checks.outcome)).toEqual(['b-1 passed', 'a-1 pending Re-running…'])

    mocks.readChangeRequest.mockResolvedValue(checksRead([sibling, check('a-2', 'pending')]))
    await advance(6_000)
    expect(shown(result.current.checks.outcome)).toEqual(['b-1 passed', 'a-2 pending'])
    unmount()
  })

  it('holds only the re-run rows: a check that finishes meanwhile shows its result', async () => {
    const before = [check('run-1'), check('lint-1', 'pending', 'lint')]
    const { result, unmount } = await rerun(
      before,
      ['run-1'],
      checksRead([check('lint-1', 'pending', 'lint')]),
    )

    mocks.readChangeRequest.mockResolvedValue(checksRead([check('lint-1', 'passed', 'lint')]))
    await advance(6_000)
    expect(shown(result.current.checks.outcome)).toEqual([
      'lint-1 passed',
      'run-1 pending Re-running…',
    ])
    unmount()
  })

  // Fails with `reruns.set(url, ...)` replacing the entry in `noteCheckRerun`
  // (change-request-check-reruns.ts): the second re-run dropped the first one's held row.
  it('keeps the first re-run held when a second one re-runs another check', async () => {
    const unit = check('unit-1', 'failed', 'unit')
    const lint = check('lint-1', 'failed', 'lint')
    const detail = await rerun([unit, lint], ['unit-1'], checksRead([lint]))
    expect(shown(detail.result.current.checks.outcome)).toEqual([
      'lint-1 failed',
      'unit-1 pending Re-running…',
    ])

    await act(() =>
      detail.result.current.write.write({ action: 'rerun-checks', checkIds: ['lint-1'] }),
    )
    await advance(0)

    expect(shown(detail.result.current.checks.outcome)).toEqual([
      'lint-1 pending Re-running…',
      'unit-1 pending Re-running…',
    ])
    // Each check's new run settles its own row.
    mocks.readChangeRequest.mockResolvedValue(
      checksRead([lint, check('unit-2', 'pending', 'unit')]),
    )
    await advance(6_000)
    expect(shown(detail.result.current.checks.outcome)).toEqual([
      'lint-1 pending Re-running…',
      'unit-2 pending',
    ])
    detail.unmount()
  })

  // Fails without `endRerun` deleting the entry (change-request-check-reruns.ts): a re-run's
  // entry stayed in the module's map for the window's life.
  it('is forgotten once its rows settled and its timed reads are made', async () => {
    const detail = await rerun([check('run-1')], ['run-1'], checksRead([]))
    const url = `https://github.com/o/r/pull/${request}`
    mocks.readChangeRequest.mockResolvedValue(checksRead([check('run-2', 'pending')]))
    const watch = watchForgetting(url)
    await advance(6_000)
    expect(shown(detail.result.current.checks.outcome)).toEqual(['run-2 pending'])
    expect(watch.forgotten()).toBe(false)

    await advance(10_000)

    expect(watch.forgotten()).toBe(true)
    watch.stop()
    detail.unmount()
  })

  it('is forgotten at its 2 minutes, though no read settled it', async () => {
    const detail = await rerun([check('run-1')], ['run-1'], checksRead([]))
    const url = `https://github.com/o/r/pull/${request}`
    const watch = watchForgetting(url)
    await advance(20_000)
    expect(watch.forgotten()).toBe(false)

    await advance(100_000)

    expect(shown(detail.result.current.checks.outcome)).toEqual([])
    expect(watch.forgotten()).toBe(true)
    watch.stop()
    detail.unmount()
  })

  it('outlasts a failed read, until the two minutes pass', async () => {
    const failure = { section: 'checks', outcome: { ok: false, code: 'unknown', message: 'x' } }
    const { result, client, unmount } = await rerun([check('run-1')], ['run-1'], failure)
    expect(shown(result.current.checks.outcome)).toBe('failed')

    mocks.readChangeRequest.mockResolvedValue(checksRead([]))
    await advance(6_000)
    expect(shown(result.current.checks.outcome)).toEqual(['run-1 pending Re-running…'])

    await advance(2 * 60_000)
    await act(() => client.refetchQueries())
    await advance(0)
    expect(shown(result.current.checks.outcome)).toEqual([])
    unmount()
  })
})
