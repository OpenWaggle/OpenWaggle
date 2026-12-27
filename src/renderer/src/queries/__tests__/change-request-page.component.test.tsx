import type { ChangeRequestListQuery } from '@shared/types/change-request-page'
import type { SessionHostEventPayload } from '@shared/types/session-host-event'
import { act, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderHookWithQueryClient } from '@/test-utils/query-test-utils'
import {
  useChangeRequestFigure,
  useChangeRequestHostPage,
  useChangeRequestList,
} from '../change-request-page'
import {
  useChangeRequestCheckLog,
  useChangeRequestCommits,
  useChangeRequestDetail,
  useChangeRequestFiles,
  useChangeRequestLabelCandidates,
  useChangeRequestPatch,
  useChangeRequestReviewerCandidates,
  useChangeRequestViewedFiles,
} from '../change-request-page-sections'
import { LIST_REFRESH_MS } from '../change-request-page-events'
import { useChangeRequestWrite } from '../change-request-page-writes'

type HostListener = (event: {
  readonly cursor: { readonly hostInstanceId: string; readonly sequence: number }
  readonly timestamp: number
  readonly payload: SessionHostEventPayload
}) => void

const mocks = vi.hoisted(() => ({
  hostListeners: new Set<HostListener>(),
  listHostChangeRequests: vi.fn(),
  readChangeRequestFigure: vi.fn(),
  readChangeRequest: vi.fn(),
  writeChangeRequest: vi.fn(),
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    listHostChangeRequests: mocks.listHostChangeRequests,
    readChangeRequestFigure: mocks.readChangeRequestFigure,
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
const QUERY: ChangeRequestListQuery = { view: 'review-requested', state: 'open', filters: {} }
const LIST = { hosts: [] }
const FIGURE = { count: 3, capped: false, hosts: [] }

function sectionOf(request: string | { readonly section: string }) {
  return typeof request === 'string' ? request : request.section
}

/** Lets `ms` of fake time pass, with what the queries started meanwhile. */
async function wait(ms: number) {
  await act(() => vi.advanceTimersByTimeAsync(ms))
}

function changed(key: string) {
  act(() => {
    for (const listener of mocks.hostListeners) {
      listener({
        cursor: { hostInstanceId: 'host', sequence: 1 },
        timestamp: 1,
        payload: { kind: 'change-requests-changed', key, url: URL, change: 'write' },
      })
    }
  })
}

afterEach(() => {
  vi.useRealTimers()
})

beforeEach(() => {
  vi.clearAllMocks()
  mocks.hostListeners.clear()
  mocks.listHostChangeRequests.mockResolvedValue(LIST)
  mocks.readChangeRequestFigure.mockResolvedValue(FIGURE)
  mocks.readChangeRequest.mockImplementation(
    async (_target: unknown, request: string | { readonly section: string }) => ({
      section: sectionOf(request),
      outcome: { ok: true, value: { read: sectionOf(request) } },
    }),
  )
})

describe('Pull requests page queries', () => {
  it('reads the list, a next page and the figure again when a request changes', async () => {
    const { result } = renderHookWithQueryClient(() => ({
      list: useChangeRequestList(QUERY),
      page: useChangeRequestHostPage(QUERY, 'github.com', 'c2'),
      idle: useChangeRequestHostPage(QUERY, 'github.com', null),
      figure: useChangeRequestFigure(),
    }))

    await waitFor(() => expect(result.current.figure.figure).toEqual(FIGURE))
    await waitFor(() => expect(result.current.list.result).toEqual(LIST))
    expect(mocks.listHostChangeRequests).toHaveBeenCalledWith({
      ...QUERY,
      page: { host: 'github.com', cursor: 'c2' },
    })
    expect(mocks.listHostChangeRequests).toHaveBeenCalledTimes(2)

    vi.useFakeTimers({ shouldAdvanceTime: true })
    changed('github:github.com/o/r#12')
    // The lists and the figure wait for more changes first.
    await wait(LIST_REFRESH_MS - 100)
    expect(mocks.listHostChangeRequests).toHaveBeenCalledTimes(2)
    await wait(200)
    expect(mocks.listHostChangeRequests).toHaveBeenCalledTimes(4)
    expect(mocks.readChangeRequestFigure).toHaveBeenCalledTimes(2)
  })

  it('reads the lists and the figure once for a burst of ten changes in two seconds', async () => {
    renderHookWithQueryClient(() => ({
      list: useChangeRequestList(QUERY),
      figure: useChangeRequestFigure(),
    }))
    await waitFor(() => expect(mocks.readChangeRequestFigure).toHaveBeenCalledTimes(1))
    vi.useFakeTimers({ shouldAdvanceTime: true })

    for (let index = 0; index < 10; index++) {
      changed(`github:github.com/o/r#${String(index + 1)}`)
      await wait(200)
    }
    await wait(LIST_REFRESH_MS * 2)

    expect(mocks.listHostChangeRequests).toHaveBeenCalledTimes(2)
    expect(mocks.readChangeRequestFigure).toHaveBeenCalledTimes(2)
  })

  it('reads the lists and the figure once for a done write, on its event', async () => {
    mocks.writeChangeRequest.mockResolvedValue({ status: 'done', detail: null })
    const { result } = renderHookWithQueryClient(() => ({
      list: useChangeRequestList(QUERY),
      figure: useChangeRequestFigure(),
      writes: useChangeRequestWrite(URL),
    }))
    await waitFor(() => expect(mocks.readChangeRequestFigure).toHaveBeenCalledTimes(1))
    vi.useFakeTimers({ shouldAdvanceTime: true })

    await act(() => result.current.writes.write({ action: 'comment', body: 'Thanks' }))
    // The Host publishes `change-requests-changed` for the write.
    changed('github:github.com/o/r#12')
    await wait(LIST_REFRESH_MS * 2)

    expect(mocks.listHostChangeRequests).toHaveBeenCalledTimes(2)
    expect(mocks.readChangeRequestFigure).toHaveBeenCalledTimes(2)
  })

  it('answers a write whose call rejected as unknown, and reads the request and the lists again', async () => {
    mocks.writeChangeRequest.mockRejectedValue(new Error('Session Host connection lost'))
    const { result } = renderHookWithQueryClient(() => ({
      list: useChangeRequestList(QUERY),
      figure: useChangeRequestFigure(),
      detail: useChangeRequestDetail(URL),
      writes: useChangeRequestWrite(URL),
    }))
    await waitFor(() => expect(result.current.detail.outcome).not.toBeNull())
    await waitFor(() => expect(mocks.readChangeRequestFigure).toHaveBeenCalledTimes(1))
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)

    const answer = await act(() => result.current.writes.write({ action: 'close' }))

    expect(answer).toEqual({
      status: 'failed',
      code: 'unknown',
      message: 'OpenWaggle could not tell whether this was done. Check the pull request.',
    })
    expect(mocks.readChangeRequest).toHaveBeenCalledTimes(2)
    await waitFor(() => expect(mocks.listHostChangeRequests).toHaveBeenCalledTimes(2))
    expect(mocks.readChangeRequestFigure).toHaveBeenCalledTimes(2)
  })

  // Failed against UNKNOWN_OUTCOME in change-request-page-writes.ts, which said "Check the pull
  // request." on every host.
  it("names a GitLab merge request in a write's unknown outcome", async () => {
    mocks.writeChangeRequest.mockRejectedValue(new Error('Session Host connection lost'))
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const { result } = renderHookWithQueryClient(() =>
      useChangeRequestWrite('https://gitlab.example.test/acme/tools/widgets/-/merge_requests/2'),
    )

    const answer = await act(() => result.current.write({ action: 'close' }))

    expect(answer).toMatchObject({
      message: 'OpenWaggle could not tell whether this was done. Check the merge request.',
    })
  })

  it('reads nothing without a query', async () => {
    renderHookWithQueryClient(() => useChangeRequestList(null))
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)))
    expect(mocks.listHostChangeRequests).not.toHaveBeenCalled()
  })

  it("reads each section by the request's address, and again when that request changes", async () => {
    const { result } = renderHookWithQueryClient(() => [
      useChangeRequestDetail(URL),
      useChangeRequestFiles(URL),
      useChangeRequestPatch(URL, 'b.ts', 'a.ts'),
      useChangeRequestCommits(URL, 'k2'),
      useChangeRequestCheckLog(URL, 'c1'),
      useChangeRequestViewedFiles(URL),
      useChangeRequestReviewerCandidates(URL, 'mo'),
      useChangeRequestLabelCandidates(URL),
    ])

    await waitFor(() =>
      expect(result.current.map((read) => read.outcome)).toEqual(
        [
          'detail',
          'files',
          'patch',
          'commits',
          'check-log',
          'viewed-files',
          'reviewer-candidates',
          'label-candidates',
        ].map((section) => ({ ok: true, value: { read: section } })),
      ),
    )
    expect(mocks.readChangeRequest).toHaveBeenCalledWith(
      { url: URL },
      { section: 'patch', path: 'b.ts', previousPath: 'a.ts' },
    )
    expect(mocks.readChangeRequest).toHaveBeenCalledWith(
      { url: URL },
      { section: 'commits', cursor: 'k2' },
    )

    changed('github:github.com/o/other#1')
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)))
    expect(mocks.readChangeRequest).toHaveBeenCalledTimes(8)
    changed('github:github.com/o/r#12')
    await waitFor(() => expect(mocks.readChangeRequest).toHaveBeenCalledTimes(16))
  })

  it('answers a call that never reached the Host, or the wrong section, as a failure', async () => {
    mocks.readChangeRequest.mockRejectedValueOnce(new Error('No handler registered'))
    mocks.readChangeRequest.mockResolvedValueOnce({
      section: 'checks',
      outcome: { ok: true, value: {} },
    })
    const { result } = renderHookWithQueryClient(() => [
      useChangeRequestDetail(URL),
      useChangeRequestViewedFiles(URL),
      useChangeRequestDetail(null),
    ])

    await waitFor(() =>
      expect(result.current.map((read) => read.outcome)).toEqual([
        expect.objectContaining({ ok: false, code: 'unknown' }),
        {
          ok: false,
          code: 'unknown',
          message: 'The Session Host answered with another part of the change request.',
        },
        null,
      ]),
    )
  })
})
