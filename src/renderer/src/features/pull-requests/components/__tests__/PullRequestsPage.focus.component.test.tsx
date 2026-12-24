import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NO_FILTERS } from '../../lib/pull-request-filters'
import { savedViewQuery } from '../../lib/pull-request-saved-views'
import { hostRows, pageList, pageRow } from '../../lib/__tests__/pull-requests.test-utils'
import { useChangeRequestSavedViewsStore } from '../../state/change-request-saved-views-store'
import {
  host,
  hostApi,
  pane,
  renderPullRequestsPage,
  resetPage,
  row,
  rows,
  setWidth,
} from './pull-requests-page.test-utils'

/* Where focus goes when what held it leaves: Show more, a saved view's Remove, a closed request. */

const bridge = vi.hoisted(() => ({ api: {} }))
vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApiOf(bridge),
}))

const MINE = pageRow(2, { title: 'Add a theme' })
const OLDER = pageRow(4, { title: 'Older work' })
const OLDEST = pageRow(5, { title: 'Oldest work' })

beforeEach(() => {
  resetPage()
  bridge.api = hostApi()
  host.lists.set('review-requested', pageList())
  host.lists.set('mine', pageList(hostRows([MINE], { nextCursor: 'next' })))
  host.lists.set('involved', pageList())
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('Show more', () => {
  it('moves focus to the first row it shows', async () => {
    let answer: (list: ReturnType<typeof pageList>) => void = () => undefined
    bridge.api = {
      ...hostApi(),
      listHostChangeRequests: vi.fn(
        async (query: { readonly view: string; readonly page?: unknown }) =>
          query.page === undefined
            ? host.lists.get(query.view)
            : new Promise((resolve) => {
                answer = resolve
              }),
      ),
    }
    await renderPullRequestsPage()
    const more = await screen.findByRole('button', { name: 'Show more' })
    act(() => more.focus())

    fireEvent.click(more)

    // While the page is read, focus stays in the list instead of falling to the window.
    expect(document.activeElement).not.toBe(document.body)
    act(() => answer(pageList(hostRows([OLDER, OLDEST]))))
    // The first of the new rows, as the list orders them (newest first).
    await waitFor(() => expect(rows()[1]).toHaveFocus())
    expect(rows()).toHaveLength(3)
  })
})

describe('the tab stop', () => {
  it('stays on a focused row of a later page', async () => {
    host.pages.set('github.com:next', pageList(hostRows([OLDER])))
    await renderPullRequestsPage()
    fireEvent.click(await screen.findByRole('button', { name: 'Show more' }))
    const older = await screen.findByRole('button', { name: /Older work/ })

    act(() => older.focus())

    expect(rows().map((button) => button.tabIndex)).toEqual([-1, 0])
  })
})

describe('a saved view’s Remove', () => {
  beforeEach(() => {
    useChangeRequestSavedViewsStore.setState({
      views: [
        { id: 'a', name: 'Mine', query: savedViewQuery('mine', NO_FILTERS) },
        { id: 'b', name: 'Drafts', query: savedViewQuery('all', { ...NO_FILTERS, draft: true }) },
      ],
    })
  })

  function removeView(name: string) {
    fireEvent.click(screen.getByRole('button', { name: `${name} options` }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove' }))
  }

  it('moves focus to the next view', async () => {
    await renderPullRequestsPage()

    removeView('Mine')

    expect(screen.getByRole('button', { name: 'Drafts' })).toHaveFocus()
  })

  it('moves focus to Save view when it removed the last view', async () => {
    await renderPullRequestsPage()

    removeView('Drafts')

    expect(screen.getByRole('button', { name: 'Save view' })).toHaveFocus()
  })
})

describe('a request closed by the browser’s Back', () => {
  it('returns focus to its row on a narrow page', async () => {
    setWidth(500)
    const { router } = await renderPullRequestsPage()
    fireEvent.click(await screen.findByRole('button', { name: /Add a theme/ }))
    await waitFor(() => expect(pane('Request')).toHaveFocus())

    await act(async () => {
      router.history.back()
    })

    await waitFor(() => expect(pane('Pull requests')).toBeVisible())
    expect(row('Add a theme')).toHaveFocus()
  })
})
