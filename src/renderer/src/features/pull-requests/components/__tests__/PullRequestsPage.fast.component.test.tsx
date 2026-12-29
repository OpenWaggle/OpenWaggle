import type {
  ChangeRequestListQuery,
  ChangeRequestPageList,
  ChangeRequestWindowReadOptions,
} from '@shared/types/change-request-page'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { Button } from '@/shared/ui/Button'
import { COLD_IMPORT_TIMEOUT_MS } from '@/test-utils/cold-import'
import { hostRows, pageList, pageRow } from '../../lib/__tests__/pull-requests.test-utils'
import {
  PULL_REQUESTS_PREFETCH_INTENT_MS,
  usePullRequestsPagePrefetchIntent,
} from '../../pull-requests-loaders'
import {
  resetPullRequestRowPrefetchForTests,
  ROW_PREFETCH_INTENT_MS,
} from '../../hooks/usePullRequestRowPrefetch'
import {
  host,
  hostApi,
  renderPullRequestsPage,
  resetPage,
  rows,
} from './pull-requests-page.test-utils'

/*
 * Fast Pull requests page UX (#702): cached last-known paint marked as refreshing, per-host
 * progressive arrival without waiting on the slowest host, row detail hover/focus prefetch with
 * 100 ms dwell and rapid-scroll cancellation, and zero-launch-IPC sidebar hover/focus preload.
 */

const bridge = vi.hoisted(() => ({ api: {} }))
vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApiOf(bridge),
}))

const GITHUB_ROW = pageRow(10, {
  title: 'GitHub PR',
  url: 'https://github.com/acme/widgets/pull/10',
  repository: { provider: 'github', host: 'github.com', owner: 'acme', repository: 'widgets' },
})
const SOURCE_ROW = pageRow(20, {
  title: 'Source PR',
  url: 'https://source.tanstack.com/@acme/widgets/pull/20',
  repository: {
    provider: 'tanstack-source',
    host: 'source.tanstack.com',
    owner: 'acme',
    repository: 'widgets',
  },
})

function deferred<T>() {
  let resolve: (value: T) => void = () => {}
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

let api = hostApi()

beforeAll(async () => {
  await import('../PullRequestsPage')
}, COLD_IMPORT_TIMEOUT_MS)

beforeEach(() => {
  resetPage()
  resetPullRequestRowPrefetchForTests()
  api = hostApi()
  bridge.api = api
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('cached last-known paint and refreshing indicator', () => {
  it('paints cached rows at once marked as refreshing, then replaces them seamlessly when live lands', async () => {
    const liveReview = deferred<ChangeRequestPageList>()
    const liveMine = deferred<ChangeRequestPageList>()
    const liveInvolved = deferred<ChangeRequestPageList>()
    const cachedAt = Date.now() - 120_000
    api.readChangeRequestFigure.mockResolvedValue({
      count: 1,
      capped: false,
      hosts: [
        {
          provider: 'github',
          host: 'github.com',
          outcome: { ok: true, value: { count: 1, capped: false } },
        },
      ],
    })
    api.listHostChangeRequests.mockImplementation(
      (query: ChangeRequestListQuery, options?: ChangeRequestWindowReadOptions) => {
        if (options?.cached) {
          if (query.view === 'mine') {
            return Promise.resolve({ ...pageList(hostRows([GITHUB_ROW])), cachedAt })
          }
          return Promise.resolve({ hosts: [] })
        }
        if (query.view === 'review-requested') return liveReview.promise
        if (query.view === 'mine') return liveMine.promise
        return liveInvolved.promise
      },
    )

    await renderPullRequestsPage()

    // Cached row paints immediately AND is explicitly marked as refreshing (never shown as fresh).
    await waitFor(() => expect(screen.getByText('GitHub PR')).toBeInTheDocument())
    expect(screen.getByText(/Refreshing…/)).toBeInTheDocument()

    // Live reads settle: fresh title replaces cached title and the refreshing strip disappears.
    const freshRow = pageRow(10, { ...GITHUB_ROW, title: 'GitHub PR (fresh)' })
    act(() => {
      liveReview.resolve(pageList(hostRows([])))
      liveMine.resolve(pageList(hostRows([freshRow])))
      liveInvolved.resolve(pageList(hostRows([freshRow])))
    })

    await waitFor(() => expect(screen.getByText('GitHub PR (fresh)')).toBeInTheDocument())
    await waitFor(() => expect(screen.queryByText(/Refreshing…/)).toBeNull())
  })

  it('paints cached snapshot before figure resolves and reports snapshot.cachedAt on refresh failure', async () => {
    const figurePending = deferred<{
      readonly count: number
      readonly capped: boolean
      readonly hosts: readonly []
    }>()
    const cachedAt = Date.now() - 120_000
    api.readChangeRequestFigure.mockReturnValue(figurePending.promise)
    api.listHostChangeRequests.mockImplementation(
      (query: ChangeRequestListQuery, options?: ChangeRequestWindowReadOptions) => {
        if (options?.cached) {
          if (query.view === 'mine') {
            return Promise.resolve({ ...pageList(hostRows([GITHUB_ROW])), cachedAt })
          }
          return Promise.resolve({ hosts: [] })
        }
        if (query.view === 'mine') return Promise.reject(new Error('Host offline'))
        return Promise.resolve(pageList(hostRows([])))
      },
    )

    await renderPullRequestsPage()

    // Cached snapshot paints immediately even while `figure` has not answered yet.
    await waitFor(() => expect(screen.getByText('GitHub PR')).toBeInTheDocument())
    // On live failure, StaleListNotice uses snapshot.cachedAt ("2m ago"), never epoch 0 ("20816d ago").
    const notice = await screen.findByRole('status')
    expect(notice).toHaveTextContent(/Could not refresh\. Showing what was read 2m ago\./)
    expect(notice).not.toHaveTextContent(/20\d{3}d ago/)
  })
})

describe('per-host progressive arrival', () => {
  it('shows faster host rows immediately while slower host shows a loading status row', async () => {
    const githubPending = deferred<ChangeRequestPageList>()
    api.readChangeRequestFigure.mockResolvedValue({
      count: 0,
      capped: false,
      hosts: [
        {
          provider: 'github',
          host: 'github.com',
          outcome: { ok: true, value: { count: 0, capped: false } },
        },
        {
          provider: 'tanstack-source',
          host: 'source.tanstack.com',
          outcome: { ok: true, value: { count: 0, capped: false } },
        },
      ],
    })
    api.listHostChangeRequests.mockImplementation(
      (query: ChangeRequestListQuery, options?: ChangeRequestWindowReadOptions) => {
        if (options?.cached) return Promise.resolve({ hosts: [] })
        if (options?.host === 'source.tanstack.com') {
          return Promise.resolve(
            query.view === 'mine'
              ? pageList({
                  ...hostRows([SOURCE_ROW], { host: 'source.tanstack.com' }),
                  provider: 'tanstack-source',
                })
              : pageList({
                  ...hostRows([], { host: 'source.tanstack.com' }),
                  provider: 'tanstack-source',
                }),
          )
        }
        return githubPending.promise
      },
    )

    await renderPullRequestsPage()

    // Source rows arrive without waiting for GitHub, with a subtle per-host loading row.
    await waitFor(() => expect(screen.getByText('Source PR')).toBeInTheDocument())
    expect(screen.getByText('Loading github.com…')).toBeInTheDocument()

    // GitHub arrives: its row joins the list and the per-host loading row clears.
    act(() => {
      githubPending.resolve(pageList(hostRows([GITHUB_ROW])))
    })

    await waitFor(() => expect(screen.getByText('GitHub PR')).toBeInTheDocument())
    await waitFor(() => expect(screen.queryByText('Loading github.com…')).toBeNull())
  })
})

describe('row detail hover and focus prefetch', () => {
  it('cancels on fast hover-through and prefetches detail and checks after 100 ms dwell', async () => {
    host.lists.set('review-requested', pageList(hostRows([GITHUB_ROW])))
    host.lists.set('mine', pageList(hostRows([SOURCE_ROW])))
    host.lists.set('involved', pageList(hostRows([GITHUB_ROW, SOURCE_ROW])))

    await renderPullRequestsPage()
    await waitFor(() => expect(rows()).toHaveLength(2))
    api.readChangeRequest.mockClear()

    vi.useFakeTimers({ shouldAdvanceTime: true })
    const [firstRow] = rows()
    const rowContainer = firstRow?.closest('div')
    if (!firstRow || !rowContainer) throw new Error('Expected first PullRequestRow')

    // Fast sweep across the row (< 100 ms) fires zero Host reads.
    fireEvent.pointerEnter(rowContainer)
    await act(() => vi.advanceTimersByTimeAsync(ROW_PREFETCH_INTENT_MS - 30))
    fireEvent.pointerLeave(rowContainer)
    await act(() => vi.advanceTimersByTimeAsync(ROW_PREFETCH_INTENT_MS * 2))
    expect(api.readChangeRequest).not.toHaveBeenCalled()

    // Resting keyboard focus for >= 100 ms prefetches detail + checks once.
    fireEvent.focus(firstRow)
    await act(() => vi.advanceTimersByTimeAsync(ROW_PREFETCH_INTENT_MS + 20))
    expect(api.readChangeRequest).toHaveBeenCalledWith({ url: GITHUB_ROW.url }, 'detail')
    expect(api.readChangeRequest).toHaveBeenCalledWith({ url: GITHUB_ROW.url }, 'checks')
  })
})

function SidebarHoverHarness() {
  const intent = usePullRequestsPagePrefetchIntent()
  return (
    <Button type="button" {...intent}>
      Pull requests
    </Button>
  )
}

describe('sidebar Pull requests hover/focus preload', () => {
  it('fires zero IPC on mount or fast hover-through', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    render(<SidebarHoverHarness />)

    // Zero launch IPC on mount.
    await act(() => vi.advanceTimersByTimeAsync(PULL_REQUESTS_PREFETCH_INTENT_MS * 2))
    expect(api.listHostChangeRequests).not.toHaveBeenCalled()

    // Fast hover-through cancels cleanly before dwell.
    const button = screen.getByRole('button', { name: 'Pull requests' })
    fireEvent.pointerEnter(button)
    await act(() => vi.advanceTimersByTimeAsync(PULL_REQUESTS_PREFETCH_INTENT_MS - 30))
    fireEvent.pointerLeave(button)
    await act(() => vi.advanceTimersByTimeAsync(PULL_REQUESTS_PREFETCH_INTENT_MS * 2))
    expect(api.listHostChangeRequests).not.toHaveBeenCalled()
  })
})
