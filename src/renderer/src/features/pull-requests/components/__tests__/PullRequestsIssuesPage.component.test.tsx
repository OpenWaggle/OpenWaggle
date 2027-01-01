import { detectPlatform } from '@tanstack/react-hotkeys'
import {
  type AnyRouter,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PULL_REQUESTS_ISSUES_PAGE_ID } from '@/shared/lib/sidebar-pages'
import { SidebarPageFrame } from '@/shell'
import { useUIStore } from '@/shell/ui-store'
import { usePageKindStore } from '../../state/page-kind-store'
import { PullRequestsIssuesPage } from '../PullRequestsIssuesPage'

/*
 * Pull requests & Issues in its frame, under a memory router's `/pages/$page` route. The two
 * tabs' bodies have their own tests; a stand-in for each names the tab that rendered. The route's
 * search parser has its own test (`routes/__tests__/-sidebar-page-route-search.unit.test.ts`).
 */

const reads = vi.hoisted(() => {
  const state: {
    reviews: { count: number; capped: boolean } | null
    issues: { count: number; capped: boolean } | null
  } = { reviews: null, issues: null }
  return state
})

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    getUpdateStatus: async () => ({ type: 'idle' }),
    onUpdateStatus: () => () => undefined,
  }),
}))
vi.mock('@/queries/change-request-page', () => ({
  useChangeRequestFigure: () => ({
    figure: reads.reviews === null ? null : { ...reads.reviews, hosts: ['github.com'] },
  }),
}))
vi.mock('@/queries/issue-page', () => ({ useAssignedIssuesFigure: () => reads.issues }))
vi.mock('../PullRequestsPageBody', () => ({
  PullRequestsPageBody: () => <section aria-label="Pull requests body" />,
}))
vi.mock('@/features/issues/components', () => ({
  IssuesPageBody: () => <section aria-label="Issues body" />,
}))

const REQUEST = 'https://github.com/acme/widgets/pull/7'
const OTHER_REQUEST = 'https://github.com/acme/widgets/pull/9'
const ISSUE = 'https://github.com/acme/widgets/issues/42'

const initialKind = usePageKindStore.getInitialState()

async function renderPage(search = '') {
  const root = createRootRoute({ component: Outlet })
  const routeTree = root.addChildren([
    createRoute({
      getParentRoute: () => root,
      path: '/pages/$page',
      component: () => (
        <SidebarPageFrame title="Pull requests & Issues" tabsInBar>
          <PullRequestsIssuesPage />
        </SidebarPageFrame>
      ),
    }),
  ])
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({
      initialEntries: [`/pages/${PULL_REQUESTS_ISSUES_PAGE_ID}${search}`],
    }),
    scrollRestoration: () => false,
  })
  render(<RouterProvider router={router} />)
  await screen.findByRole('tablist', { name: 'Pull requests and issues' })
  return router
}

const tab = (name: RegExp) => screen.getByRole('tab', { name })
const search = (router: AnyRouter) => router.state.location.search

/** A chord as the window gets it: the physical bracket key, Shift held, Mod as the platform says. */
function pressChord(code: 'BracketLeft' | 'BracketRight', target: Element = document.body) {
  const mac = detectPlatform() === 'mac'
  const event = new KeyboardEvent('keydown', {
    key: code === 'BracketLeft' ? '{' : '}',
    code,
    shiftKey: true,
    metaKey: mac,
    ctrlKey: !mac,
    bubbles: true,
    cancelable: true,
  })
  act(() => {
    if (target instanceof HTMLElement) target.focus()
    target.dispatchEvent(event)
  })
  return event
}

beforeEach(() => {
  usePageKindStore.setState(initialKind, true)
  useUIStore.setState({ sidebarOpen: true })
  reads.reviews = { count: 3, capped: false }
  reads.issues = { count: 2, capped: false }
})

describe('the page’s tabs', () => {
  it('is one tablist in the bar, with what waits on the person as each tab’s number', async () => {
    await renderPage()

    const bar = screen.getByRole('banner')
    const list = screen.getByRole('tablist', { name: 'Pull requests and issues' })
    expect(bar).toContainElement(list)
    expect(bar).toHaveClass('drag-region')
    // The controls of the bar are not part of the drag region, and the tab row sits on the body.
    expect(list).toHaveClass('no-drag')
    expect(screen.getAllByRole('tab')).toHaveLength(2)
    expect(tab(/^Pull requests/)).toHaveAccessibleName('Pull requests, 3 waiting on your review')
    expect(tab(/^Issues/)).toHaveAccessibleName('Issues, 2 assigned to you')
    expect(tab(/^Pull requests/)).toHaveAttribute('aria-selected', 'true')
    expect(tab(/^Issues/)).toHaveAttribute('aria-selected', 'false')
    // The page is named for a screen reader, not drawn.
    expect(screen.getByRole('heading', { level: 1 })).toHaveClass('sr-only')
    expect(screen.getByRole('tabpanel')).toHaveAttribute(
      'aria-labelledby',
      tab(/^Pull requests/).id,
    )
    expect(screen.getByRole('region', { name: 'Pull requests body' })).toBeInTheDocument()
  })

  it('draws no number for a tab that is not known yet, and "20+" for one that is capped', async () => {
    reads.reviews = null
    reads.issues = { count: 20, capped: true }
    await renderPage()

    expect(tab(/^Pull requests/)).toHaveAccessibleName('Pull requests')
    expect(tab(/^Issues/)).toHaveAccessibleName('Issues, 20 assigned to you')
    expect(tab(/^Issues/)).toHaveTextContent('20+')
  })

  it('shows the shortcut that reaches a tab in its tooltip, and no label on the tab', async () => {
    await renderPage()

    const mac = detectPlatform() === 'mac'
    expect(tab(/^Pull requests/)).toHaveAttribute(
      'title',
      `Pull requests (${mac ? '⌘⇧[' : 'Ctrl + Shift + ['})`,
    )
    expect(tab(/^Issues/)).toHaveAttribute('title', `Issues (${mac ? '⌘⇧]' : 'Ctrl + Shift + ]'})`)
    expect(tab(/^Issues/).querySelector('kbd')).toBeNull()
  })

  it('moves between the tabs with Left and Right while a tab has focus, wrapping', async () => {
    const router = await renderPage()

    act(() => tab(/^Pull requests/).focus())
    fireEvent.keyDown(tab(/^Pull requests/), { key: 'ArrowRight' })

    await waitFor(() => expect(tab(/^Issues/)).toHaveAttribute('aria-selected', 'true'))
    expect(tab(/^Issues/)).toHaveFocus()
    expect(screen.getByRole('region', { name: 'Issues body' })).toBeInTheDocument()
    expect(search(router)).toEqual({ kind: 'issues' })

    fireEvent.keyDown(tab(/^Issues/), { key: 'ArrowRight' })
    await waitFor(() => expect(tab(/^Pull requests/)).toHaveAttribute('aria-selected', 'true'))
    expect(tab(/^Pull requests/)).toHaveFocus()
    // One tab stop: only the selected tab is in the tab order.
    expect(tab(/^Issues/)).toHaveAttribute('tabindex', '-1')
  })

  it('selects a tab with a click', async () => {
    await renderPage()

    fireEvent.click(tab(/^Issues/))

    await waitFor(() => expect(tab(/^Issues/)).toHaveAttribute('aria-selected', 'true'))
  })
})

describe('the tab keys', () => {
  it.each(['metaKey', 'ctrlKey', 'altKey', 'shiftKey'] as const)(
    'ignore the arrows held with %s',
    async (modifier) => {
      await renderPage()

      fireEvent.keyDown(tab(/^Pull requests/), { key: 'ArrowRight', [modifier]: true })

      expect(tab(/^Pull requests/)).toHaveAttribute('aria-selected', 'true')
    },
  )
})

describe('the tab shortcut', () => {
  it('goes to the next tab with Mod+Shift+] and the previous with Mod+Shift+[', async () => {
    await renderPage()

    const next = pressChord('BracketRight')
    expect(next.defaultPrevented).toBe(true)
    await waitFor(() => expect(tab(/^Issues/)).toHaveAttribute('aria-selected', 'true'))

    pressChord('BracketLeft')
    await waitFor(() => expect(tab(/^Pull requests/)).toHaveAttribute('aria-selected', 'true'))
  })

  it('works from a text field, as the pinned Session shortcuts do', async () => {
    await renderPage()
    const field = document.createElement('input')
    document.body.append(field)

    pressChord('BracketRight', field)

    await waitFor(() => expect(tab(/^Issues/)).toHaveAttribute('aria-selected', 'true'))
    field.remove()
  })

  it('leaves the chord alone while a native dialog is open', async () => {
    await renderPage()
    const dialog = document.createElement('dialog')
    dialog.setAttribute('open', '')
    document.body.append(dialog)

    expect(pressChord('BracketRight').defaultPrevented).toBe(false)
    dialog.remove()
  })

  it('leaves the chord alone while a dialog is open', async () => {
    await renderPage()
    const dialog = document.createElement('div')
    dialog.setAttribute('aria-modal', 'true')
    document.body.append(dialog)

    const event = pressChord('BracketRight')

    expect(event.defaultPrevented).toBe(false)
    expect(tab(/^Pull requests/)).toHaveAttribute('aria-selected', 'true')
    dialog.remove()
  })

  it('is not Mod+1 and Mod+2, which open the pinned Sessions', async () => {
    await renderPage()
    const mac = detectPlatform() === 'mac'

    act(() => {
      document.body.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: '2',
          code: 'Digit2',
          metaKey: mac,
          ctrlKey: !mac,
          bubbles: true,
        }),
      )
    })

    expect(tab(/^Pull requests/)).toHaveAttribute('aria-selected', 'true')
  })

  it('belongs to the page: the chord is left alone once the page is gone', async () => {
    await renderPage()
    expect(pressChord('BracketRight').defaultPrevented).toBe(true)

    cleanup()

    expect(pressChord('BracketRight').defaultPrevented).toBe(false)
  })
})

describe('which tab opens', () => {
  it('is the tab used last, with that tab’s open item, when the link names none', async () => {
    usePageKindStore.getState().remember('issues', ISSUE)

    const router = await renderPage()

    await waitFor(() => expect(search(router)).toEqual({ issue: ISSUE }))
    expect(tab(/^Issues/)).toHaveAttribute('aria-selected', 'true')
  })

  it('is the Pull requests tab for an install that never used the page', async () => {
    const router = await renderPage()

    expect(tab(/^Pull requests/)).toHaveAttribute('aria-selected', 'true')
    expect(search(router)).toEqual({})
  })

  it('is the tab of the item a link names, whatever was left last', async () => {
    usePageKindStore.getState().remember('issues', ISSUE)
    await renderPage(`?request=${encodeURIComponent(REQUEST)}`)
    expect(tab(/^Pull requests/)).toHaveAttribute('aria-selected', 'true')
  })

  it('is the Issues tab for a link to an issue, after the Pull requests tab was left last', async () => {
    usePageKindStore.getState().remember('pull-requests', REQUEST)
    const router = await renderPage(`?issue=${encodeURIComponent(ISSUE)}`)

    expect(tab(/^Issues/)).toHaveAttribute('aria-selected', 'true')
    // The link stands: nothing is restored over an item it opens.
    expect(search(router)).toEqual({ issue: ISSUE })
    await waitFor(() => expect(usePageKindStore.getState().kind).toBe('issues'))
    expect(usePageKindStore.getState().selected).toEqual({
      'pull-requests': REQUEST,
      issues: ISSUE,
    })
  })

  it('is the tab a link names without an item', async () => {
    usePageKindStore.getState().remember('pull-requests', null)
    await renderPage('?kind=issues')
    expect(tab(/^Issues/)).toHaveAttribute('aria-selected', 'true')
  })
})

describe('each tab keeps its own open item', () => {
  it('reopens the item a tab had when the person comes back to it', async () => {
    const router = await renderPage(`?request=${encodeURIComponent(REQUEST)}`)

    await act(async () => {
      await router.navigate({
        to: '/pages/$page',
        params: { page: PULL_REQUESTS_ISSUES_PAGE_ID },
        search: { issue: ISSUE },
      })
    })
    expect(tab(/^Issues/)).toHaveAttribute('aria-selected', 'true')

    fireEvent.click(tab(/^Pull requests/))
    await waitFor(() => expect(search(router)).toEqual({ request: REQUEST }))

    fireEvent.click(tab(/^Issues/))
    await waitFor(() => expect(search(router)).toEqual({ issue: ISSUE }))
  })

  it('forgets an item once it is closed, so the tab opens on its list', async () => {
    const router = await renderPage(`?request=${encodeURIComponent(OTHER_REQUEST)}`)
    await waitFor(() =>
      expect(usePageKindStore.getState().selected['pull-requests']).toBe(OTHER_REQUEST),
    )

    await act(async () => {
      await router.navigate({
        to: '/pages/$page',
        params: { page: PULL_REQUESTS_ISSUES_PAGE_ID },
        search: { kind: 'pull-requests' },
      })
    })

    await waitFor(() => expect(usePageKindStore.getState().selected['pull-requests']).toBeNull())
    fireEvent.click(tab(/^Issues/))
    await waitFor(() => expect(tab(/^Issues/)).toHaveAttribute('aria-selected', 'true'))
    fireEvent.click(tab(/^Pull requests/))
    await waitFor(() => expect(search(router)).toEqual({ kind: 'pull-requests' }))
  })
})
