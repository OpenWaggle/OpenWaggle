import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  hostFailure,
  hostRows,
  pageList,
  pageRow,
} from '../../lib/__tests__/pull-requests.test-utils'
import {
  host,
  hostApi,
  hostChanged,
  renderPullRequestsPage,
  resetPage,
  row,
  rows,
} from './pull-requests-page.test-utils'

/* The list of the Pull requests page (stories 35 to 37), on the real queries. */

const bridge = vi.hoisted(() => ({ api: {} }))
vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApiOf(bridge),
}))

const REVIEW = pageRow(1, { title: 'Fix the parser' })
const MINE = pageRow(2, { title: 'Add a theme' })
const OTHER = pageRow(3, { title: 'Update docs' })
const OLDER = pageRow(4, { title: 'Older work' })
const KEY_OF_MINE = 'github:github.com/acme/jotter#2'

let api = hostApi()

beforeEach(() => {
  resetPage()
  api = hostApi()
  bridge.api = api
  host.lists.set('review-requested', pageList(hostRows([REVIEW]), hostFailure('unsupported')))
  host.lists.set('mine', pageList(hostRows([MINE])))
  host.lists.set('involved', pageList(hostRows([REVIEW, MINE, OTHER])))
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('the list (stories 35 and 37)', () => {
  it('groups All under headings, each request once, with each tab’s count', async () => {
    await renderPullRequestsPage()

    await waitFor(() => expect(rows()).toHaveLength(3))
    // Each heading is heard as its word and its count apart, though drawn as "Other 1".
    const headings = screen.getAllByRole('heading', { level: 3 })
    expect(headings).toHaveLength(3)
    expect(headings[0]).toHaveAccessibleName('Needs my review, 1 request')
    expect(headings[1]).toHaveAccessibleName('Mine, 1 request')
    expect(headings[2]).toHaveAccessibleName('Other, 1 request')
    expect(headings.map((heading) => heading.querySelector('[aria-hidden]')?.textContent)).toEqual([
      '1',
      '1',
      '1',
    ])
    // "Other" names no tab, so it says what it holds; the named groups need no such words.
    const other = screen.getByRole('heading', { level: 3, name: 'Other, 1 request' })
    const otherHolds =
      'Requests that mention you or that you commented on. A request of yours, or one waiting on your review, shows here until its own group lists it.'
    expect(other).toHaveAttribute('title', otherHolds)
    expect(other).toHaveAccessibleDescription(otherHolds)
    expect(screen.getByRole('heading', { level: 3, name: 'Mine, 1 request' })).not.toHaveAttribute(
      'title',
    )
    expect(rows()[0]).toHaveTextContent('Fix the parser')
    // Each tab is heard as its word and its count apart, though drawn as "Mine 1".
    const tabs = screen.getAllByRole('tab')
    expect(tabs[0]).toHaveAccessibleName('All')
    expect(tabs[1]).toHaveAccessibleName('Needs my review, 1 request')
    expect(tabs[2]).toHaveAccessibleName('Mine, 1 request')
    expect(tabs[1]?.querySelector('[aria-hidden]')).toHaveTextContent(/^1$/)
    // GitLab cannot tell what waits on review: said once in a quiet line, with no failure mark
    // and nothing to press. Failed against the CircleAlert row PullRequestHostFailure.tsx drew
    // for every failure.
    const cannot = screen.getByText(/gitlab.com said unsupported/)
    expect(cannot.closest('[data-qa]')?.querySelector('svg')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull()
  })

  it('shows one view without headings on its own tab', async () => {
    await renderPullRequestsPage()

    fireEvent.click(await screen.findByRole('tab', { name: /Mine/ }))

    expect(screen.getByRole('tab', { name: /Mine/ })).toHaveAttribute('aria-selected', 'true')
    expect(screen.queryAllByRole('heading', { level: 3 })).toEqual([])
    await waitFor(() => expect(rows()).toHaveLength(1))
    expect(row('Add a theme')).toBeTruthy()
  })

  it('offers Retry for a host that failed, and Settings > Connections for a missing sign-in', async () => {
    host.lists.set('mine', pageList(hostRows([MINE]), hostFailure('rate-limited', 'ghe.example')))
    host.lists.set(
      'involved',
      pageList(hostRows([OTHER]), hostFailure('not-authenticated', 'gitlab.com')),
    )
    const { router } = await renderPullRequestsPage()

    expect(await screen.findByRole('button', { name: 'Retry' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Open Settings > Connections' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/settings/connections'))
  })

  it('says when no host is connected, and leads to Connections', async () => {
    for (const view of ['review-requested', 'mine', 'involved']) host.lists.set(view, pageList())
    await renderPullRequestsPage()

    expect(await screen.findByText('No source control host connected')).toBeTruthy()
    // Failed against "Sign in to GitHub with gh, or save a token", which named one provider.
    expect(
      screen.getByText(/^Sign in with gh, glab or src, or save a token in Settings > Connections/u),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Open Connections' })).toBeTruthy()
  })

  it('shows skeleton rows while the first read runs', async () => {
    host.lists.delete('involved')
    await renderPullRequestsPage()

    expect(screen.getByRole('tabpanel')).toHaveAttribute('aria-busy', 'true')
    expect(screen.queryAllByRole('button', { name: /pull request:/ })).toEqual([])
  })

  it('says the Host could not be asked, and reads again on Retry', async () => {
    host.lists.set('involved', new Error('No handler registered'))
    await renderPullRequestsPage()

    const retry = await screen.findByRole('button', { name: 'Try again' })
    host.lists.set('involved', pageList(hostRows([OTHER])))
    fireEvent.click(retry)

    await waitFor(() => expect(rows().length).toBeGreaterThan(0))
  })
})

describe('a read again', () => {
  it('keeps the rows it showed when a read again fails, says how old they are, and retries', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    await renderPullRequestsPage()
    await waitFor(() => expect(rows()).toHaveLength(3))
    const listReads = () => api.listHostChangeRequests.mock.calls.length
    const before = listReads()
    host.lists.set('involved', new Error('The Host stopped'))

    hostChanged(MINE.url, KEY_OF_MINE)
    await act(() => vi.advanceTimersByTimeAsync(6000))

    expect(listReads()).toBeGreaterThan(before)
    expect(rows()).toHaveLength(3)
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
    const notice = await screen.findByRole('status')
    expect(notice).toHaveTextContent('Could not refresh. Showing what was read just now.')

    host.lists.set('involved', pageList(hostRows([REVIEW, MINE, OTHER])))
    fireEvent.click(within(notice).getByRole('button', { name: 'Retry' }))

    await waitFor(() => expect(screen.queryByText(/Could not refresh/)).toBeNull())
    expect(rows()).toHaveLength(3)
  })
})

describe('later pages', () => {
  it('shows a host’s next page under Show more', async () => {
    host.lists.set('mine', pageList(hostRows([MINE], { nextCursor: 'next' })))
    host.pages.set('github.com:next', pageList(hostRows([OLDER])))
    await renderPullRequestsPage()

    fireEvent.click(await screen.findByRole('button', { name: 'Show more' }))

    expect(await screen.findByRole('button', { name: /Older work/ })).toBeTruthy()
    const mine = screen.getByRole('tab', { name: /Mine/ })
    expect(mine.querySelector('[aria-hidden]')).toHaveTextContent(/^1\+$/)
    expect(mine).toHaveAccessibleName('Mine, 1 request, more to show')
    expect(api.listHostChangeRequests).toHaveBeenCalledWith(
      expect.objectContaining({ view: 'mine', page: { host: 'github.com', cursor: 'next' } }),
    )
  })

  it('keeps a shown next page, and reads it again, when the first page is read again', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    host.lists.set('mine', pageList(hostRows([MINE], { nextCursor: 'next' })))
    host.pages.set('github.com:next', pageList(hostRows([OLDER])))
    await renderPullRequestsPage()
    fireEvent.click(await screen.findByRole('button', { name: 'Show more' }))
    await screen.findByRole('button', { name: /Older work/ })
    const pageReads = () =>
      api.listHostChangeRequests.mock.calls.filter(([query]) => query.page !== undefined).length

    hostChanged(MINE.url, KEY_OF_MINE)
    await act(() => vi.advanceTimersByTimeAsync(6000))

    expect(pageReads()).toBe(2)
    expect(screen.getByRole('button', { name: /Older work/ })).toBeTruthy()
  })
})

describe('a request shows once (Show more)', () => {
  const urlsShown = () =>
    rows().map((button) => button.closest('[data-url]')?.getAttribute('data-url'))

  it('leaves out of a later page a request another group shows', async () => {
    host.lists.set('involved', pageList(hostRows([REVIEW, MINE, OTHER], { nextCursor: 'next' })))
    host.pages.set('github.com:next', pageList(hostRows([MINE, OLDER])))
    await renderPullRequestsPage()

    fireEvent.click(await screen.findByRole('button', { name: 'Show more' }))

    await screen.findByRole('button', { name: /Older work/ })
    expect(urlsShown()).toEqual([REVIEW.url, MINE.url, OTHER.url, OLDER.url])
  })

  it('leaves out of a later page a request its group’s earlier page shows', async () => {
    host.lists.set('mine', pageList(hostRows([MINE], { nextCursor: 'next' })))
    // Updated between the reads, a request moves from one page to the next.
    host.pages.set('github.com:next', pageList(hostRows([MINE, OLDER], { nextCursor: 'third' })))
    host.pages.set('github.com:third', pageList(hostRows([OLDER, pageRow(5, { title: 'Bump' })])))
    await renderPullRequestsPage()
    fireEvent.click(await screen.findByRole('tab', { name: /Mine/ }))

    fireEvent.click(await screen.findByRole('button', { name: 'Show more' }))
    await screen.findByRole('button', { name: /Older work/ })
    fireEvent.click(screen.getByRole('button', { name: 'Show more' }))

    await screen.findByRole('button', { name: /Bump/ })
    expect(urlsShown()).toEqual([MINE.url, OLDER.url, pageRow(5).url])
  })

  it('leaves out of a lower group’s later page a request a higher group’s later page shows', async () => {
    host.lists.set('mine', pageList(hostRows([MINE], { nextCursor: 'mine-2' })))
    host.lists.set('involved', pageList(hostRows([OTHER], { nextCursor: 'other-2' })))
    host.pages.set('github.com:mine-2', pageList(hostRows([OLDER])))
    host.pages.set('github.com:other-2', pageList(hostRows([OLDER, pageRow(5, { title: 'Bump' })])))
    await renderPullRequestsPage()
    await waitFor(() => expect(rows()).toHaveLength(3))

    const [mineMore, otherMore] = screen.getAllByRole('button', { name: 'Show more' })
    fireEvent.click(otherMore ?? document.body)
    await screen.findByRole('button', { name: /Bump/ })
    fireEvent.click(mineMore ?? document.body)

    // Read first under Other, the request moves to Mine once Mine's later page lists it.
    await waitFor(() => expect(urlsShown()[2]).toBe(OLDER.url))
    expect(urlsShown()).toEqual([REVIEW.url, MINE.url, OLDER.url, OTHER.url, pageRow(5).url])
  })

  it('keeps its later pages shown across a tab switch, each request once', async () => {
    host.lists.set('mine', pageList(hostRows([MINE], { nextCursor: 'mine-2' })))
    host.lists.set('involved', pageList(hostRows([OTHER], { nextCursor: 'other-2' })))
    host.pages.set('github.com:mine-2', pageList(hostRows([OLDER])))
    host.pages.set('github.com:other-2', pageList(hostRows([OLDER])))
    await renderPullRequestsPage()
    await waitFor(() => expect(rows()).toHaveLength(3))
    for (const button of screen.getAllByRole('button', { name: 'Show more' })) {
      fireEvent.click(button)
    }
    await waitFor(() => expect(urlsShown()).toContain(OLDER.url))

    fireEvent.click(screen.getByRole('tab', { name: /Mine/ }))
    fireEvent.click(screen.getByRole('tab', { name: /All/ }))

    // Mine's later page is still shown, so Other's leaves the request out.
    await waitFor(() => expect(urlsShown()).toEqual([REVIEW.url, MINE.url, OLDER.url, OTHER.url]))
  })

  it('shows Other with its Show more when its first page holds only requests above it', async () => {
    host.lists.set('involved', pageList(hostRows([REVIEW, MINE], { nextCursor: 'next' })))
    host.pages.set('github.com:next', pageList(hostRows([OLDER])))
    await renderPullRequestsPage()
    await waitFor(() => expect(rows()).toHaveLength(2))

    fireEvent.click(screen.getByRole('button', { name: 'Show more' }))

    expect(await screen.findByRole('button', { name: /Older work/ })).toBeTruthy()
    const other = screen.getAllByRole('heading', { level: 3 }).at(-1)
    expect(other).toHaveAccessibleName('Other, 0 requests, more to show')
    expect(other?.querySelector('[aria-hidden]')).toHaveTextContent('0+')
  })
})

describe('moving through the list from the keyboard', () => {
  it('is one Tab stop, and the arrows, Home and End move between rows', async () => {
    await renderPullRequestsPage()
    await waitFor(() => expect(rows()).toHaveLength(3))
    const [first, second, third] = rows()

    expect(rows().map((button) => button.tabIndex)).toEqual([0, -1, -1])
    act(() => first?.focus())
    fireEvent.keyDown(first ?? document.body, { key: 'ArrowDown' })
    expect(second).toHaveFocus()
    fireEvent.keyDown(second ?? document.body, { key: 'End' })
    expect(third).toHaveFocus()
    fireEvent.keyDown(third ?? document.body, { key: 'Home' })
    expect(first).toHaveFocus()
    // The row focused last is the one Tab comes back to.
    act(() => third?.focus())
    expect(rows().map((button) => button.tabIndex)).toEqual([-1, -1, 0])
  })
})

describe('the header controls in the frame’s bar', () => {
  it('draws the host menu and Refresh in the page frame’s header', async () => {
    await renderPullRequestsPage()
    const header = screen.getByRole('banner')

    expect(within(header).getByRole('heading', { level: 1, name: 'Pull requests' })).toBeTruthy()
    expect(await within(header).findByRole('button', { name: 'Refresh' })).toBeTruthy()
    expect(within(header).getByRole('button', { name: /All hosts/ })).toBeTruthy()
  })
})
