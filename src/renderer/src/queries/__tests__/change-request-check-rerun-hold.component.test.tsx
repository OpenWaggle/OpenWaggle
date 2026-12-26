import type { ChangeRequestCheck } from '@shared/types/change-request-hosted'
import { act } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderHookWithQueryClient } from '@/test-utils/query-test-utils'
import { useChangeRequestDetailChecks } from '../change-request-page-sections'
import { useChangeRequestWrite } from '../change-request-page-writes'
import { useChangeRequestChecks } from '../change-request-reads'
import { advance, check, checksRead, shown, watchForgetting } from './check-rerun-fixtures'

/* A second re-run, and the end of a re-run's hold (issue #702). */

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

// A re-run is kept per request for the module's life: each test re-runs on its own request.
let request = 200

/** Shows `before`, re-runs `ids`, and answers the read after the write with `after`. */
async function rerun(before: readonly ChangeRequestCheck[], ids: string[], after: unknown) {
  mocks.readChangeRequest.mockResolvedValueOnce(checksRead(before))
  request += 1
  const url = `https://github.com/o/r/pull/${String(request)}`
  const detail = renderHookWithQueryClient(() => ({
    checks: useChangeRequestDetailChecks(url),
    write: useChangeRequestWrite(url),
  }))
  await advance(0)
  mocks.readChangeRequest.mockResolvedValue(after)
  await act(() => detail.result.current.write.write({ action: 'rerun-checks', checkIds: ids }))
  await advance(0)
  return { ...detail, url }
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

describe('a re-run that joins another, and the end of a hold', () => {
  // Fails with `held` kept whole when `heldCheckRows` stores a read (change-request-check-reruns.ts):
  // A's new run, shown when C was re-run, counted as shown before, and A's old run stayed held.
  it('holds no settled check again when a later re-run joins the first', async () => {
    const [a1, b1, c1] = [check('a-1', 'failed', 'a'), check('b-1', 'failed', 'b'), check('c-1')]
    const a2 = check('a-2', 'pending', 'a')
    const detail = await rerun([a1, b1, c1], ['a-1', 'b-1'], checksRead([a1, b1, c1]))
    // GitHub lists A's new run, not yet B's.
    mocks.readChangeRequest.mockResolvedValue(checksRead([a2, b1, c1]))
    await advance(6_000)
    expect(shown(detail.result.current.checks.outcome)).toEqual([
      'a-2 pending',
      'b-1 pending Re-running…',
      'c-1 failed',
    ])

    await act(() =>
      detail.result.current.write.write({ action: 'rerun-checks', checkIds: ['c-1'] }),
    )
    await advance(0)

    expect(shown(detail.result.current.checks.outcome)).toEqual([
      'a-2 pending',
      'b-1 pending Re-running…',
      'c-1 pending Re-running…',
    ])
    detail.unmount()
  })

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
    mocks.readChangeRequest.mockResolvedValue(checksRead([check('run-2', 'pending')]))
    const watch = watchForgetting(detail.url)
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
    const watch = watchForgetting(detail.url)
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

  // Fails with `endHold` returning when the joined re-run has no read of its own
  // (change-request-check-reruns.ts): the inspector, which does not poll, kept the row held.
  it('reads once at its 2 minutes when no read answered since a second re-run', async () => {
    const [a1, b1] = [check('a-1', 'failed', 'a'), check('b-1', 'failed', 'b')]
    mocks.readChangeRequest.mockResolvedValue(checksRead([a1, b1]))
    const url = 'https://github.com/o/r/pull/299'
    const inspector = renderHookWithQueryClient(() => ({
      checks: useChangeRequestChecks(url),
      write: useChangeRequestWrite(url),
    }))
    await advance(0)
    mocks.readChangeRequest.mockResolvedValue(checksRead([b1]))
    await act(() =>
      inspector.result.current.write.write({ action: 'rerun-checks', checkIds: ['a-1'] }),
    )
    await advance(0)
    expect(shown(inspector.result.current.checks.outcome)).toEqual([
      'b-1 failed',
      'a-1 pending Re-running…',
    ])
    // From the second re-run on, the host answers no read.
    mocks.readChangeRequest.mockReturnValue(new Promise(() => undefined))
    void inspector.result.current.write.write({ action: 'rerun-checks', checkIds: ['b-1'] })
    await advance(60_000)
    expect(shown(inspector.result.current.checks.outcome)).toContain('a-1 pending Re-running…')
    const reads = mocks.readChangeRequest.mock.calls.length
    mocks.readChangeRequest.mockResolvedValue(checksRead([check('a-2', 'pending', 'a'), b1]))

    await advance(61_000)

    expect(mocks.readChangeRequest.mock.calls.length).toBe(reads + 1)
    expect(shown(inspector.result.current.checks.outcome)).toEqual(['a-2 pending', 'b-1 failed'])
    inspector.unmount()
  })
})
