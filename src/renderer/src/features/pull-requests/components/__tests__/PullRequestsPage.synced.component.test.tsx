import type { ChangeRequestLinkedSession } from '@shared/types/change-request-linked-sessions'
import { SessionId } from '@shared/types/brand'
import {
  linkedChangeRequestIdentityFromUrl,
  linkedChangeRequestKey,
} from '@shared/utils/change-request-url'
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NO_FILTERS } from '../../lib/pull-request-filters'
import { pageList, pageRow } from '../../lib/__tests__/pull-requests.test-utils'
import { usePullRequestsViewStore } from '../../state/pull-requests-view-store'
import {
  GITHUB,
  HOSTS,
  SOURCE,
  copyOn,
  hostsAnswer,
  part,
  shownRows,
} from './pull-requests-page.synced-fixtures'
import {
  host,
  hostApi,
  renderPullRequestsPage,
  resetPage,
  rows,
} from './pull-requests-page.test-utils'

/*
 * A request synced between GitHub and TanStack Source while its copies arrive (ADR 0109): the
 * selection is the open copy's address, so rows joining or parting never move it.
 */

const bridge = vi.hoisted(() => ({ api: {} }))
vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApiOf(bridge),
}))

let api = hostApi()

beforeEach(() => {
  resetPage()
  api = hostApi()
  bridge.api = api
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('a synced request whose copies arrive at different times', () => {
  // Failed against pull-request-rows-focus.ts `rowProps`, which marked a row open by its own
  // address only: the joined row, opening GitHub, lost the Source copy's selection.
  it.each([
    ['GitHub first, with the GitHub copy open', [GITHUB], GITHUB.url, 'row'],
    ['TanStack Source first, with the Source copy open', [SOURCE], SOURCE.url, 'other'],
  ])('keeps the selection when %s', async (_case, first, selected, joinedMark) => {
    const provider = first[0]?.repository.provider ?? 'github'
    await hostsAnswer(null, part(provider, first))
    const page = await renderPullRequestsPage(`?request=${encodeURIComponent(selected)}`)
    await waitFor(() => expect(shownRows()).toEqual([[selected, null, 'row']]))

    await hostsAnswer(page, part('github', [GITHUB]), part('tanstack-source', [SOURCE]))

    await waitFor(() => expect(shownRows()).toEqual([[GITHUB.url, SOURCE.url, joinedMark]]))
    expect(page.router.state.location.search).toEqual({ request: selected })
  })

  it('parts the row again when the Source copy falls behind, and the open copy stays open', async () => {
    await hostsAnswer(null, part('github', [GITHUB]), part('tanstack-source', [SOURCE]))
    const page = await renderPullRequestsPage(`?request=${encodeURIComponent(SOURCE.url)}`)
    await waitFor(() => expect(shownRows()).toEqual([[GITHUB.url, SOURCE.url, 'other']]))

    const moved = copyOn('github', 'd83b6f1')
    await hostsAnswer(page, part('github', [moved]), part('tanstack-source', [SOURCE]))

    await waitFor(() =>
      expect(shownRows()).toEqual([
        [GITHUB.url, null, null],
        [SOURCE.url, null, 'row'],
      ]),
    )
    expect(page.router.state.location.search).toEqual({ request: SOURCE.url })
  })

  it('keeps the GitHub row and its selection when the Source host fails', async () => {
    await hostsAnswer(null, part('github', [GITHUB]), part('tanstack-source', [SOURCE]))
    const page = await renderPullRequestsPage(`?request=${encodeURIComponent(GITHUB.url)}`)
    await waitFor(() => expect(shownRows()).toEqual([[GITHUB.url, SOURCE.url, 'row']]))

    await hostsAnswer(page, part('github', [GITHUB]), part('tanstack-source', 'failed'))

    await waitFor(() => expect(shownRows()).toEqual([[GITHUB.url, null, 'row']]))
    expect(screen.getAllByText(/source\.tanstack\.com/).length).toBeGreaterThan(0)
  })
})

describe('a synced request on the page', () => {
  const NOTES = pageRow(12, {
    url: 'https://source.tanstack.com/@acme/notes/pull/12',
    repository: {
      provider: 'tanstack-source',
      host: HOSTS['tanstack-source'],
      owner: 'acme',
      repository: 'notes',
    },
    projectPath: null,
  })

  // Failed against PullRequestsViewTabs.tsx `tabGroup` without `lists.copies`: the tab said
  // "Mine 3" for two requests.
  it('counts it once in the tab and under its heading', async () => {
    await hostsAnswer(null, part('github', [GITHUB]), part('tanstack-source', [SOURCE, NOTES]))
    await renderPullRequestsPage()

    const mine = await screen.findByRole('tab', { name: 'Mine, 2 requests' })
    expect(screen.getByRole('heading', { name: 'Needs my review, 2 requests' })).toBeVisible()
    fireEvent.click(mine)
    await waitFor(() => expect(rows()).toHaveLength(2))
  })

  // Failed against pull-request-filters.ts `hostFilters` without the chosen host: both hosts
  // were read, so the row joined its GitHub copy and opened it under a filter naming Source.
  it("shows the chosen host's copy alone, with no control, under a one-host filter", async () => {
    api.listHostChangeRequests.mockImplementation(async (query) => {
      const parts = [part('github', [GITHUB]), part('tanstack-source', [SOURCE])]
      const hosts = query.filters.hosts
      return pageList(...parts.filter((each) => hosts === undefined || hosts.includes(each.host)))
    })
    usePullRequestsViewStore.setState({
      tab: 'mine',
      filters: { ...NO_FILTERS, host: HOSTS['tanstack-source'] },
    })
    await renderPullRequestsPage()

    await waitFor(() => expect(shownRows()).toEqual([[SOURCE.url, null, null]]))
    expect(screen.queryByRole('button', { name: /^Open the .* copy of/ })).toBeNull()
  })
})

function keyOf(url: string) {
  const identity = linkedChangeRequestIdentityFromUrl(url)
  return identity === null ? '' : linkedChangeRequestKey(identity)
}

function session(id: string, watching: boolean) {
  const value: ChangeRequestLinkedSession = {
    sessionId: SessionId(id),
    title: `Session ${id}`,
    projectPath: '/work/widgets',
    watching,
    archived: false,
    onRequestBranch: false,
  }
  return value
}

describe("a synced row's Sessions", () => {
  // Failed against hooks/useRowsLinkedSessions.ts reading the open copy's address only: the row
  // said "1 session", without the watch made on the Source copy.
  it('counts a Session that links either copy, once, watching when it watches either', async () => {
    api.readChangeRequestLinkedSessions.mockImplementation(async () => ({
      requests: [
        { key: keyOf(GITHUB.url), sessions: [session('a', false)] },
        { key: keyOf(SOURCE.url), sessions: [session('a', true), session('b', false)] },
      ],
    }))
    await hostsAnswer(null, part('github', [GITHUB]), part('tanstack-source', [SOURCE]))
    await renderPullRequestsPage()

    expect(
      await screen.findByRole('button', { name: '2 sessions, 1 watching' }, { timeout: 5000 }),
    ).toBeInTheDocument()
  })
})

describe("a synced request's copy on a later page", () => {
  // Failed against hooks/usePullRequestLists.ts pairing the first pages only: the Source copy
  // "Show more" read stayed a second row under the GitHub one.
  it('joins the row above when "Show more" reads it', async () => {
    host.pages.set(`${HOSTS['tanstack-source']}:p2`, pageList(part('tanstack-source', [SOURCE])))
    await hostsAnswer(null, part('github', [GITHUB]), part('tanstack-source', [], 'p2'))
    usePullRequestsViewStore.setState({ tab: 'mine' })
    await renderPullRequestsPage()
    await waitFor(() => expect(shownRows()).toEqual([[GITHUB.url, null, null]]))

    fireEvent.click(screen.getByRole('button', { name: 'Show more' }))

    await waitFor(() => expect(shownRows()).toEqual([[GITHUB.url, SOURCE.url, null]]))
  })
})

describe('focus on a row whose other copy arrives', () => {
  // Failed against pull-request-synced-rows.ts `rowKey`, which keyed a joined row by its GitHub
  // copy's address: a Source row that GitHub's copy joined was a new element, and focus fell to
  // the page's body.
  it.each([
    ['GitHub', GITHUB],
    ['TanStack Source', SOURCE],
  ])('keeps the focused element when %s came first', async (_name, first) => {
    await hostsAnswer(null, part(first.repository.provider, [first]))
    const page = await renderPullRequestsPage()
    await waitFor(() => expect(shownRows()).toEqual([[first.url, null, null]]))
    const focused = rows()[0]
    focused?.focus()

    await hostsAnswer(page, part('github', [GITHUB]), part('tanstack-source', [SOURCE]))

    await waitFor(() => expect(shownRows()).toEqual([[GITHUB.url, SOURCE.url, null]]))
    expect(document.activeElement).toBe(focused)
  })

  // Failed against components/PullRequestsList.tsx without `useRowFocusKept`, and against the hook
  // taking every `focusout` for leaving the list: the Source row of a parted pair went when the
  // pair joined again, and focus fell to the page's body.
  it('focuses the joined row when the focused row of a parted pair goes', async () => {
    // As Chromium does and jsdom does not: a focused element that is removed gets a `focusout`.
    const removeChild = Node.prototype.removeChild
    vi.spyOn(Node.prototype, 'removeChild').mockImplementation(function remove(this: Node, child) {
      const focused = document.activeElement
      if (focused !== null && child.contains(focused)) {
        focused.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
      }
      return removeChild.call(this, child)
    })
    const behind = copyOn('tanstack-source', '05ac9e2')
    await hostsAnswer(null, part('github', [GITHUB]), part('tanstack-source', [behind]))
    const page = await renderPullRequestsPage()
    await waitFor(() => expect(rows()).toHaveLength(2))
    rows()
      .find((row) => row.dataset.url === SOURCE.url)
      ?.focus()

    await hostsAnswer(page, part('github', [GITHUB]), part('tanstack-source', [SOURCE]))

    await waitFor(() => expect(shownRows()).toEqual([[GITHUB.url, SOURCE.url, null]]))
    await waitFor(() => expect(document.activeElement).toBe(rows()[0]))
  })

  it('leaves focus the person moved out of the list', async () => {
    const behind = copyOn('tanstack-source', '05ac9e2')
    await hostsAnswer(null, part('github', [GITHUB]), part('tanstack-source', [behind]))
    const page = await renderPullRequestsPage()
    await waitFor(() => expect(rows()).toHaveLength(2))
    rows()[1]?.focus()
    rows()[1]?.blur()

    await hostsAnswer(page, part('github', [GITHUB]), part('tanstack-source', [SOURCE]))

    await waitFor(() => expect(shownRows()).toEqual([[GITHUB.url, SOURCE.url, null]]))
    expect(document.activeElement).toBe(document.body)
  })

  // Failed against hooks/useRowFocusKept.ts restoring when `focused` changed: focusing a row and
  // moving focus out in one task took it back to the row once the effect ran.
  it('does not take focus back from the person who moved it out right after focusing a row', async () => {
    await hostsAnswer(null, part('github', [GITHUB]), part('tanstack-source', [SOURCE]))
    await renderPullRequestsPage()
    await waitFor(() => expect(rows()).toHaveLength(1))

    act(() => {
      rows()[0]?.focus()
      rows()[0]?.blur()
    })

    expect(document.activeElement).toBe(document.body)
  })
})
