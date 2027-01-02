import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { hostRows, pageList, pageRow } from '../../lib/__tests__/pull-requests.test-utils'
import {
  DETAIL_HEADING,
  PAGE_DETAIL,
  REQUEST_KEY,
  REQUEST_URL,
} from './pull-requests-page.detail-fixtures'
import {
  host,
  hostApi,
  hostChanged,
  pane,
  renderPullRequestsPage,
  resetPage,
  row,
  setWidth,
} from './pull-requests-page.test-utils'

/* The list beside the real request detail, loaded through the page's lazy slot (story 38). */

const bridge = vi.hoisted(() => ({ api: {} }))
vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApiOf(bridge),
}))

const DETAIL_ROW = pageRow(10655, {
  title: PAGE_DETAIL.detail.title,
  url: REQUEST_URL,
  repository: { provider: 'github', host: 'github.com', owner: 'acme', repository: 'tools' },
})
const OTHER = pageRow(3, { title: 'Update docs' })

let api = hostApi()

beforeEach(() => {
  resetPage()
  api = hostApi()
  bridge.api = api
  host.lists.set('review-requested', pageList(hostRows([DETAIL_ROW])))
  host.lists.set('mine', pageList())
  host.lists.set('involved', pageList(hostRows([DETAIL_ROW, OTHER])))
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

/** The detail's heading, which names the request and its number. */
const heading = () => screen.findByRole('heading', { name: DETAIL_HEADING }, { timeout: 5000 })

describe('the list beside the request (story 38)', () => {
  it('opens a row’s request beside the list and keeps it in the page’s link', async () => {
    const { router } = await renderPullRequestsPage()
    expect(await screen.findByText('Choose a request to read it here.')).toBeTruthy()

    fireEvent.click(await screen.findByRole('button', { name: /Update docs/ }))

    await waitFor(() => expect(router.state.location.search).toEqual({ request: OTHER.url }))
    expect(row('Update docs')).toHaveAttribute('aria-current', 'true')
    expect(pane('Pull requests')).toBeVisible()
  })

  it('closes the request from Back to the list', async () => {
    const { router } = await renderPullRequestsPage(`?request=${encodeURIComponent(REQUEST_URL)}`)
    await heading()

    fireEvent.click(screen.getByRole('button', { name: 'Back to the list' }))

    await waitFor(() => expect(router.state.location.search).toEqual({ kind: 'pull-requests' }))
    expect(screen.getByText('Choose a request to read it here.')).toBeTruthy()
  })

  it('hides the list from the Code tab, and shows it again', async () => {
    const search = `?request=${encodeURIComponent(REQUEST_URL)}&tab=code`
    await renderPullRequestsPage(search)
    const toggle = await screen.findByRole('button', { name: 'Hide list' }, { timeout: 5000 })

    fireEvent.click(toggle)
    expect(pane('Pull requests')).not.toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Hide list' }))
    expect(pane('Pull requests')).toBeVisible()
  })

  // A 800 px window with the sidebar at its default 316 px leaves the page 484: side by side, in
  // a 224 px column, as the design shows it, and not one pane at a time.
  it('keeps the list beside the request on the page an 800 px window leaves', async () => {
    setWidth(484)
    await renderPullRequestsPage(`?request=${encodeURIComponent(REQUEST_URL)}&tab=code`)
    await screen.findByRole('button', { name: 'Hide list' }, { timeout: 5000 })

    expect(pane('Pull requests')).toBeVisible()
    expect(pane('Request')).toBeVisible()
    expect(pane('Pull requests')).toHaveClass('w-56')
  })

  it('on a narrow page shows one at a time, and Escape returns to the row it came from', async () => {
    setWidth(400)
    const { router } = await renderPullRequestsPage()
    expect(pane('Request')).not.toBeVisible()

    fireEvent.click(await screen.findByRole('button', { name: /Update docs/ }))

    await waitFor(() => expect(pane('Pull requests')).not.toBeVisible())
    expect(pane('Request')).toBeVisible()
    await waitFor(() => expect(pane('Request')).toHaveFocus())
    fireEvent.keyDown(document.body, { key: 'Escape' })

    await waitFor(() => expect(router.state.location.search).toEqual({ kind: 'pull-requests' }))
    expect(pane('Pull requests')).toBeVisible()
    expect(row('Update docs')).toHaveFocus()
  })

  // Checked against `shouldHandle: leavesRequest` in PullRequestsPage.tsx.
  it('on a narrow page leaves Escape in a text field to the field, and keeps the request', async () => {
    setWidth(400)
    const search = `?request=${encodeURIComponent(REQUEST_URL)}&tab=code`
    const { router } = await renderPullRequestsPage(search)
    const filter = await screen.findByRole(
      'textbox',
      { name: 'Filter files', hidden: true },
      { timeout: 5000 },
    )

    fireEvent.keyDown(filter, { key: 'Escape' })

    expect(router.state.location.search).toEqual({ request: REQUEST_URL, tab: 'code' })
    expect(pane('Request')).toBeVisible()
  })

  it('on a narrow page offers no list control, and Back to the list returns to the list', async () => {
    // A 760 px window leaves the page narrower than the list and detail need side by side.
    setWidth(444)
    await renderPullRequestsPage(`?request=${encodeURIComponent(REQUEST_URL)}&tab=code`)
    await heading()

    expect(pane('Pull requests')).not.toBeVisible()
    expect(screen.queryByRole('button', { name: 'Hide list' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Back to the list' }))

    await waitFor(() => expect(pane('Pull requests')).toBeVisible())
  })

  it('refreshes the request’s row after a done write, on the Host’s event', async () => {
    const user = userEvent.setup()
    api.writeChangeRequest.mockResolvedValue({ status: 'done', detail: null })
    await renderPullRequestsPage(`?request=${encodeURIComponent(REQUEST_URL)}`)
    await heading()
    host.lists.set('involved', pageList(hostRows([{ ...DETAIL_ROW, state: 'closed' }, OTHER])))
    host.lists.set('review-requested', pageList(hostRows([{ ...DETAIL_ROW, state: 'closed' }])))

    await user.click(screen.getByRole('button', { name: 'More actions for this pull request' }))
    await user.click(screen.getByRole('menuitem', { name: 'Close pull request' }))
    vi.useFakeTimers({ shouldAdvanceTime: true })
    hostChanged(REQUEST_URL, REQUEST_KEY)
    await act(() => vi.advanceTimersByTimeAsync(6000))

    const list = pane('Pull requests')
    await waitFor(() =>
      expect(within(list).getByRole('button', { name: /Closed pull request/ })).toBeTruthy(),
    )
  })
})
