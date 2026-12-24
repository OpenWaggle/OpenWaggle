import type { ChangeRequestListQuery } from '@shared/types/change-request-page'
import { focusManager } from '@tanstack/react-query'
import { act, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderHookWithQueryClient } from '@/test-utils/query-test-utils'
import { useChangeRequestFigure, useChangeRequestList } from '../change-request-page'
import {
  useChangeRequestDetail,
  useChangeRequestDetailChecks,
  useChangeRequestFiles,
} from '../change-request-page-sections'
import { useChangeRequestWrite } from '../change-request-page-writes'
import { useChangeRequestChecks } from '../change-request-reads'
import { useRefreshChangeRequest, useRefreshChangeRequestLists } from '../change-request-refresh'

/* Keeping the Pull requests page current: a write's answer, Refresh and the detail's polling. */

type SectionRequest = string | { readonly section: string }

const mocks = vi.hoisted(() => ({
  readChangeRequest:
    vi.fn<
      (target: { url: string }, request: SectionRequest, options?: unknown) => Promise<unknown>
    >(),
  listHostChangeRequests: vi.fn(),
  readChangeRequestFigure: vi.fn(),
  writeChangeRequest: vi.fn(),
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    readChangeRequest: mocks.readChangeRequest,
    listHostChangeRequests: mocks.listHostChangeRequests,
    readChangeRequestFigure: mocks.readChangeRequestFigure,
    writeChangeRequest: mocks.writeChangeRequest,
    onSessionHostEvent: () => () => undefined,
    onSessionHostResyncRequired: () => () => undefined,
  }),
}))

const URL = 'https://github.com/o/r/pull/12'
const OTHER = 'https://github.com/o/r/pull/13'
const QUERY: ChangeRequestListQuery = { view: 'review-requested', state: 'open', filters: {} }
/** The parts of a request's detail these tests read; the hooks pass it on as it came. */
const OPEN = { number: 12, title: 'Open', state: 'open' }
const MERGED = { ...OPEN, state: 'merged' }

/** Orders rows the same way whatever order the reads ran in. */
function byJson(left: unknown, right: unknown) {
  return JSON.stringify(left).localeCompare(JSON.stringify(right))
}

function sectionOf(request: SectionRequest) {
  return typeof request === 'string' ? request : request.section
}

function pageDetail(value = OPEN) {
  return { detail: value, permissions: null, capabilities: {}, projectPath: null }
}

function answer(request: SectionRequest) {
  const section = sectionOf(request)
  if (section === 'detail') return { section, outcome: { ok: true, value: pageDetail() } }
  if (section === 'checks') return { section, outcome: { ok: true, value: { checks: [] } } }
  return { section, outcome: { ok: true, value: { files: [], nextCursor: null } } }
}

/** The read options of each call, by the section it read. */
function optionsBySection() {
  return mocks.readChangeRequest.mock.calls.map(([target, request, options]) => [
    target.url,
    sectionOf(request),
    options,
  ])
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.readChangeRequest.mockImplementation(async (_target, request) => answer(request))
  mocks.listHostChangeRequests.mockResolvedValue({ hosts: [] })
  mocks.readChangeRequestFigure.mockResolvedValue({ count: 0, capped: false, hosts: [] })
})

afterEach(() => {
  focusManager.setFocused(undefined)
})

describe('a write that answers the request', () => {
  it('shows its detail at once, then reads the request again', async () => {
    const { result } = renderHookWithQueryClient(() => ({
      read: useChangeRequestDetail(URL),
      write: useChangeRequestWrite(URL),
    }))
    await waitFor(() => expect(result.current.read.outcome).toMatchObject({ ok: true }))
    // The read after the write answers only when the test says so.
    let answerRead = () => {}
    mocks.readChangeRequest.mockImplementation(
      (_target, request) =>
        new Promise((resolve) => {
          answerRead = () => resolve(answer(request))
        }),
    )
    mocks.writeChangeRequest.mockResolvedValue({ status: 'done', detail: MERGED })

    let written: Promise<unknown> = Promise.resolve()
    act(() => {
      written = result.current.write.write({ action: 'close' })
    })

    await waitFor(() =>
      expect(result.current.read.outcome).toEqual({ ok: true, value: pageDetail(MERGED) }),
    )
    expect(mocks.readChangeRequest).toHaveBeenCalledTimes(2)
    await act(async () => {
      answerRead()
      await written
    })
    await waitFor(() =>
      expect(result.current.read.outcome).toEqual({ ok: true, value: pageDetail() }),
    )
  })
})

describe('Refresh', () => {
  it("reads every shown section of the request past the Host's cache, and nothing else", async () => {
    const { result } = renderHookWithQueryClient(() => ({
      detail: useChangeRequestDetail(URL),
      files: useChangeRequestFiles(URL),
      checks: useChangeRequestChecks(URL),
      other: useChangeRequestDetail(OTHER),
      refresh: useRefreshChangeRequest(),
    }))
    await waitFor(() => expect(mocks.readChangeRequest).toHaveBeenCalledTimes(4))
    mocks.readChangeRequest.mockClear()

    await act(() => result.current.refresh(URL))

    expect(optionsBySection().toSorted(byJson)).toEqual(
      [
        [URL, 'checks', { fresh: true }],
        [URL, 'detail', { fresh: true }],
        [URL, 'files', { fresh: true }],
      ].toSorted(byJson),
    )
    // Once it answered, a read goes through the cache again.
    mocks.readChangeRequest.mockClear()
    await act(() => result.current.refresh(OTHER))
    expect(optionsBySection()).toEqual([[OTHER, 'detail', { fresh: true }]])
  })

  it('reads the shown lists and the figure fresh', async () => {
    const { result } = renderHookWithQueryClient(() => ({
      list: useChangeRequestList(QUERY),
      figure: useChangeRequestFigure(),
      refresh: useRefreshChangeRequestLists(),
    }))
    await waitFor(() => expect(result.current.figure.figure).not.toBeNull())

    await act(() => result.current.refresh())

    expect(mocks.listHostChangeRequests).toHaveBeenLastCalledWith(QUERY, { fresh: true })
    expect(mocks.readChangeRequestFigure).toHaveBeenLastCalledWith({ fresh: true })
    expect(mocks.listHostChangeRequests.mock.calls[0]).toEqual([QUERY])
  })
})

describe("the shown detail's polling", () => {
  function observerOptions(client: ReturnType<typeof renderHookWithQueryClient>['client']) {
    return client
      .getQueryCache()
      .getAll()
      .map((query) => ({
        section: query.queryKey[2],
        interval: query.observers[0]?.options.refetchInterval,
      }))
  }

  it('reads the detail and its checks every minute, and the inspector does not poll', async () => {
    const page = renderHookWithQueryClient(() => [
      useChangeRequestDetail(URL),
      useChangeRequestDetailChecks(URL),
      useChangeRequestFiles(URL),
    ])
    const inspector = renderHookWithQueryClient(() => useChangeRequestChecks(URL))

    expect(observerOptions(page.client).toSorted(byJson)).toEqual(
      [
        { section: 'detail', interval: 60_000 },
        { section: 'checks', interval: 60_000 },
        { section: 'files', interval: undefined },
      ].toSorted(byJson),
    )
    expect(observerOptions(inspector.client)).toEqual([{ section: 'checks', interval: undefined }])
  })

  it('reads the detail again when the window is shown again', async () => {
    const { result } = renderHookWithQueryClient(() => useChangeRequestDetail(URL))
    await waitFor(() => expect(result.current.outcome).not.toBeNull())
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 60_000)

    act(() => {
      focusManager.setFocused(false)
      focusManager.setFocused(true)
    })

    await waitFor(() => expect(mocks.readChangeRequest).toHaveBeenCalledTimes(2))
  })
})
