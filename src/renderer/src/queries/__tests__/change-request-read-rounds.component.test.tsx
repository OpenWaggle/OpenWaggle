import type { SessionHostEventPayload } from '@shared/types/session-host-event'
import { act, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderHookWithQueryClient } from '@/test-utils/query-test-utils'
import { useChangeRequestDetail } from '../change-request-page-sections'
import { useChangeRequestWrite } from '../change-request-page-writes'

type HostListener = (event: {
  readonly cursor: { readonly hostInstanceId: string; readonly sequence: number }
  readonly timestamp: number
  readonly payload: SessionHostEventPayload
}) => void

const mocks = vi.hoisted(() => ({
  hostListeners: new Set<HostListener>(),
  readChangeRequest: vi.fn(),
  writeChangeRequest: vi.fn(),
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    readChangeRequest: mocks.readChangeRequest,
    writeChangeRequest: mocks.writeChangeRequest,
    onSessionHostEvent: (listener: HostListener) => {
      mocks.hostListeners.add(listener)
      return () => mocks.hostListeners.delete(listener)
    },
    onSessionHostResyncRequired: () => () => undefined,
  }),
}))

const URL = 'https://github.com/o/r/pull/12'
const KEY = 'github:github.com/o/r#12'

function sectionOf(request: string | { readonly section: string }) {
  return typeof request === 'string' ? request : request.section
}

/** GitHub answers each read in `ms` from now on. */
function answerReadsIn(ms: number) {
  mocks.readChangeRequest.mockImplementation(
    (_target: unknown, request: string | { readonly section: string }) =>
      new Promise((resolve) => {
        setTimeout(() => {
          resolve({ section: sectionOf(request), outcome: { ok: true, value: {} } })
        }, ms)
      }),
  )
}

/** Lets `ms` of fake time pass, with what the queries started meanwhile. */
async function wait(ms: number) {
  await act(() => vi.advanceTimersByTimeAsync(ms))
}

/** The Host's `change-requests-changed` for the request. */
function changed() {
  act(() => {
    for (const listener of mocks.hostListeners) {
      listener({
        cursor: { hostInstanceId: 'host', sequence: 1 },
        timestamp: 1,
        payload: { kind: 'change-requests-changed', key: KEY, url: URL, change: 'write' },
      })
    }
  })
}

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

beforeEach(() => {
  vi.clearAllMocks()
  mocks.hostListeners.clear()
  mocks.writeChangeRequest.mockResolvedValue({ status: 'done', detail: null })
  answerReadsIn(0)
})

describe("rounds of a request's reads", () => {
  it("reads the request once after a write's own round for the two events the write causes", async () => {
    const { result } = renderHookWithQueryClient(() => ({
      detail: useChangeRequestDetail(URL),
      writes: useChangeRequestWrite(URL),
    }))
    await waitFor(() => expect(result.current.detail.outcome).not.toBeNull())
    vi.useFakeTimers({ shouldAdvanceTime: true })
    answerReadsIn(400)

    let written = false
    const writing = result.current.writes.write({ action: 'comment', body: 'Thanks' })
    void writing.then(() => {
      written = true
    })
    await wait(0)
    expect(mocks.readChangeRequest).toHaveBeenCalledTimes(2)
    // The Host's event for the write lands while that round runs, and does not restart it.
    await wait(250)
    changed()
    await wait(200)
    expect(written).toBe(true)
    expect(mocks.readChangeRequest).toHaveBeenCalledTimes(2)
    // Its event for what that round found changed lands 250 ms after the round settled.
    await wait(200)
    changed()
    await wait(2000)
    await act(() => writing)

    expect(mocks.readChangeRequest).toHaveBeenCalledTimes(3)
  })

  it('reads the request once more for a change that lands while a round of its reads runs', async () => {
    const { result } = renderHookWithQueryClient(() => useChangeRequestDetail(URL))
    await waitFor(() => expect(result.current.outcome).not.toBeNull())
    vi.useFakeTimers({ shouldAdvanceTime: true })
    answerReadsIn(400)

    changed()
    await wait(100)
    // Another window's write: the running round may have read before it.
    changed()
    await wait(2000)

    expect(mocks.readChangeRequest).toHaveBeenCalledTimes(3)
  })

  it("reads the request at once after a write, though an event's round of its reads runs", async () => {
    const { result } = renderHookWithQueryClient(() => ({
      detail: useChangeRequestDetail(URL),
      writes: useChangeRequestWrite(URL),
    }))
    await waitFor(() => expect(result.current.detail.outcome).not.toBeNull())
    vi.useFakeTimers({ shouldAdvanceTime: true })
    answerReadsIn(400)
    changed()
    await wait(100)
    expect(mocks.readChangeRequest).toHaveBeenCalledTimes(2)

    const writing = result.current.writes.write({ action: 'comment', body: 'Thanks' })
    await wait(0)

    // That round may have read before the write; the write's own does not wait for it.
    expect(mocks.readChangeRequest).toHaveBeenCalledTimes(3)
    await wait(1000)
    await act(() => writing)
  })

  // Fails without the `delete` in `stopReadRounds` (change-request-read-rounds.ts): the request's
  // emptied entry stayed in the client's map until the client went away.
  it('keeps no entry for a request whose waiting round the closing events dropped', async () => {
    const { result, unmount } = renderHookWithQueryClient(() => useChangeRequestDetail(URL))
    await waitFor(() => expect(result.current.outcome).not.toBeNull())
    vi.useFakeTimers({ shouldAdvanceTime: true })
    answerReadsIn(400)
    changed()
    await wait(100)
    changed()
    // The first round settled at 400 ms; the one it wanted waits 300 ms more.
    await wait(400)
    const deleted = vi.spyOn(Map.prototype, 'delete')

    unmount()

    expect(deleted.mock.calls.some(([key]) => key === KEY)).toBe(true)
  })
})
