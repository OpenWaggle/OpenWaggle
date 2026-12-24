import type {
  ChangeRequestListQuery,
  ChangeRequestPageList,
} from '@shared/types/change-request-page'
import { act, fireEvent, screen, within } from '@testing-library/react'
import { useSyncExternalStore } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import { NO_FILTERS } from '../../lib/pull-request-filters'
import {
  hostFailure,
  hostRows,
  pageList,
  pageRow,
} from '../../lib/__tests__/pull-requests.test-utils'
import { useChangeRequestSavedViewsStore } from '../../state/change-request-saved-views-store'
import { usePullRequestsViewStore } from '../../state/pull-requests-view-store'
import type { ChangeRequestDetailSlotProps } from '../ChangeRequestDetailSlot'
import { PullRequestsPage } from '../PullRequestsPage'

const { route, navigateMock, lists, hostPages } = vi.hoisted(() => {
  const listeners = new Set<() => void>()
  const state: { search: { readonly request?: string } } = { search: {} }
  return {
    route: {
      state,
      listeners,
      subscribe: (listener: () => void) => {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
    },
    navigateMock: vi.fn(),
    lists: new Map<string, ChangeRequestPageList | null>(),
    hostPages: new Map<string, ChangeRequestPageList>(),
  }
})

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => navigateMock,
  useSearch: () => useSyncExternalStore(route.subscribe, () => route.state.search),
}))
vi.mock('@/queries/change-request-page', () => ({
  useChangeRequestList: (query: ChangeRequestListQuery) => ({
    result: lists.get(query.view) ?? null,
    refreshing: false,
    error: null,
    readAt: 0,
  }),
  useChangeRequestHostPage: (_query: ChangeRequestListQuery, host: string, cursor: string) => ({
    result: hostPages.get(`${host}:${cursor}`) ?? null,
    refreshing: false,
    error: null,
  }),
}))
// The page's own part of the detail: Back and the list's visibility, which it hands the detail
// (`ChangeRequestDetailSlotProps`). The detail's own tests cover the rest.
vi.mock('@/features/change-request-detail', async () => {
  const { Button } = await import('@/shared/ui/Button')
  return {
    ChangeRequestDetail: ({ onClose, listHidden, onToggleList }: ChangeRequestDetailSlotProps) => (
      <div>
        <Button onClick={onClose}>Back</Button>
        {onToggleList === null ? null : (
          <Button onClick={onToggleList}>{listHidden ? 'Show the list' : 'Hide the list'}</Button>
        )}
      </div>
    ),
  }
})
vi.mock('@/queries/change-request-linked-sessions', () => ({
  useChangeRequestLinkedSessions: () => ({ sessionsOf: () => [], loaded: true, error: null }),
}))
vi.mock('../../hooks/useProjects', () => ({
  useProjects: () => ({ paths: [], label: (path: string) => path }),
}))

const REVIEW = pageRow(1, { title: 'Fix the parser' })
const MINE = pageRow(2, { title: 'Add a theme' })
const OTHER = pageRow(3, { title: 'Update docs' })

function navigateTo(search: { readonly request?: string }) {
  route.state.search = search
  for (const listener of route.listeners) listener()
}

/** A pane by its name, found even while hidden, when it has no role to a screen reader. */
function pane(name: 'Pull requests' | 'Request') {
  const element = document.querySelector<HTMLElement>(`section[aria-label="${name}"]`)
  if (element === null) throw new Error(`No ${name} pane`)
  return element
}

const rows = () => screen.getAllByRole('button', { name: /pull request:/ })
const row = (title: string) => screen.getByRole('button', { name: new RegExp(title) })

function setWidth(width: number) {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, width, 800),
  )
}

beforeEach(() => {
  navigateMock.mockReset()
  navigateMock.mockImplementation((options: { readonly search?: { readonly request?: string } }) =>
    act(() => navigateTo(options.search ?? {})),
  )
  route.state.search = {}
  lists.clear()
  hostPages.clear()
  lists.set('review-requested', pageList(hostRows([REVIEW]), hostFailure('unsupported')))
  lists.set('mine', pageList(hostRows([MINE])))
  lists.set('involved', pageList(hostRows([REVIEW, MINE, OTHER])))
  usePullRequestsViewStore.setState({ tab: 'all', filters: NO_FILTERS, removedView: null })
  useChangeRequestSavedViewsStore.setState({ views: [] })
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('the list (stories 35 and 37)', () => {
  it('groups All under headings, each request once, with each tab’s count', () => {
    renderWithQueryClient(<PullRequestsPage />)

    const headings = screen.getAllByRole('heading').map((heading) => heading.textContent)
    expect(headings).toEqual(['Needs my review1', 'Mine1', 'Other1'])
    expect(rows().map((button) => button.textContent?.includes('Fix the parser'))).toEqual([
      true,
      false,
      false,
    ])
    expect(screen.getByRole('tab', { name: /Needs my review/ })).toHaveTextContent('1')
    // GitLab cannot tell what waits on review: said once, with nothing to press.
    expect(screen.getByText(/gitlab.com said unsupported/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull()
  })

  it('shows one view without headings on its own tab', () => {
    renderWithQueryClient(<PullRequestsPage />)

    fireEvent.click(screen.getByRole('tab', { name: /Mine/ }))

    expect(screen.getByRole('tab', { name: /Mine/ })).toHaveAttribute('aria-selected', 'true')
    expect(screen.queryAllByRole('heading')).toEqual([])
    expect(rows()).toHaveLength(1)
    expect(row('Add a theme')).toBeTruthy()
  })

  it('offers Retry for a host that failed, and Settings > Connections for a missing sign-in', () => {
    lists.set('mine', pageList(hostRows([MINE]), hostFailure('rate-limited', 'ghe.example')))
    lists.set(
      'involved',
      pageList(hostRows([OTHER]), hostFailure('not-authenticated', 'gitlab.com')),
    )
    renderWithQueryClient(<PullRequestsPage />)

    expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Open Settings > Connections' }))
    expect(navigateMock).toHaveBeenCalledWith({
      to: '/settings/$tab',
      params: { tab: 'connections' },
    })
  })

  it('says when no host is connected, and leads to Connections', () => {
    lists.set('review-requested', pageList())
    lists.set('mine', pageList())
    lists.set('involved', pageList())
    renderWithQueryClient(<PullRequestsPage />)

    expect(screen.getByText('No source control host connected')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Open Connections' })).toBeTruthy()
  })

  it('shows skeleton rows while the first read runs', () => {
    lists.set('involved', null)
    renderWithQueryClient(<PullRequestsPage />)

    expect(screen.getByRole('tabpanel')).toHaveAttribute('aria-busy', 'true')
    expect(screen.queryAllByRole('button', { name: /pull request:/ })).toEqual([])
  })

  it('shows a host’s next page under Show more', () => {
    lists.set('mine', pageList(hostRows([MINE], { nextCursor: 'next' })))
    hostPages.set('github.com:next', pageList(hostRows([pageRow(4, { title: 'Older work' })])))
    renderWithQueryClient(<PullRequestsPage />)

    fireEvent.click(screen.getByRole('button', { name: 'Show more' }))

    expect(row('Older work')).toBeTruthy()
    expect(screen.getByRole('tab', { name: /Mine/ })).toHaveTextContent('1+')
  })
})

describe('moving through the list from the keyboard', () => {
  it('is one Tab stop, and the arrows, Home and End move between rows', () => {
    renderWithQueryClient(<PullRequestsPage />)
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

describe('the list beside the request (story 38)', () => {
  it('opens a request beside the list and keeps it in the page’s link', () => {
    renderWithQueryClient(<PullRequestsPage />)
    expect(screen.getByText('Choose a request to read it here.')).toBeTruthy()

    fireEvent.click(row('Add a theme'))

    expect(navigateMock).toHaveBeenCalledWith({
      to: '/pages/$page',
      params: { page: 'pull-requests' },
      search: { request: MINE.url },
    })
    expect(row('Add a theme')).toHaveAttribute('aria-current', 'true')
    expect(screen.getByRole('region', { name: 'Pull requests' })).toBeVisible()
  })

  it('hides the list to give the request the width, and shows it again', async () => {
    navigateTo({ request: MINE.url })
    renderWithQueryClient(<PullRequestsPage />)
    const list = pane('Pull requests')

    // The detail is a chunk of its own, loaded when a request first opens.
    fireEvent.click(await screen.findByRole('button', { name: 'Hide the list' }))
    expect(list).not.toBeVisible()

    fireEvent.click(screen.getByRole('button', { name: 'Show the list' }))
    expect(list).toBeVisible()
  })

  it('on a narrow page shows one at a time, and Escape returns to the row it came from', () => {
    setWidth(500)
    renderWithQueryClient(<PullRequestsPage />)
    const list = pane('Pull requests')
    const detail = pane('Request')
    expect(detail).not.toBeVisible()

    fireEvent.click(row('Update docs'))

    expect(list).not.toBeVisible()
    expect(detail).toBeVisible()
    expect(detail).toHaveFocus()

    fireEvent.keyDown(document.body, { key: 'Escape' })

    expect(navigateMock).toHaveBeenLastCalledWith({
      to: '/pages/$page',
      params: { page: 'pull-requests' },
      search: {},
    })
    expect(list).toBeVisible()
    expect(row('Update docs')).toHaveFocus()
  })

  it('on a narrow page offers no list control, so only Back leaves the request', async () => {
    // A 760 px window leaves the page narrower than the list and detail need side by side.
    setWidth(444)
    navigateTo({ request: OTHER.url })
    renderWithQueryClient(<PullRequestsPage />)
    const detail = pane('Request')
    const back = await within(detail).findByRole('button', { name: 'Back' })

    expect(detail).toBeVisible()
    expect(within(detail).queryByRole('button', { name: /the list/ })).toBeNull()
    expect(navigateMock).not.toHaveBeenCalled()

    fireEvent.click(back)

    expect(navigateMock).toHaveBeenLastCalledWith({
      to: '/pages/$page',
      params: { page: 'pull-requests' },
      search: {},
    })
    expect(pane('Pull requests')).toBeVisible()
  })
})
