import type { ChangeRequestHostList, ChangeRequestPageRow } from '@shared/types/change-request-page'
import type { SourceControlProviderId } from '@shared/types/change-request'
import type { ChangeRequestLinkedSession } from '@shared/types/change-request-linked-sessions'
import { SessionId } from '@shared/types/brand'
import {
  linkedChangeRequestIdentityFromUrl,
  linkedChangeRequestKey,
} from '@shared/utils/change-request-url'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NO_FILTERS } from '../../lib/pull-request-filters'
import { pageList, pageRow } from '../../lib/__tests__/pull-requests.test-utils'
import { usePullRequestsViewStore } from '../../state/pull-requests-view-store'
import {
  host,
  hostApi,
  type PageView,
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

const HOSTS: Readonly<Record<'github' | 'tanstack-source', string>> = {
  github: 'github.com',
  'tanstack-source': 'source.tanstack.com',
}

function copyOn(provider: 'github' | 'tanstack-source', head = 'b157c0f') {
  const owner = provider === 'github' ? 'acme' : '@acme'
  return pageRow(7, {
    title: 'Trim parts when parsing',
    url: `https://${HOSTS[provider]}/${owner}/widgets/pull/7`,
    repository: { provider, host: HOSTS[provider], owner: 'acme', repository: 'widgets' },
    headCommit: head,
    projectPath: null,
  })
}

const GITHUB = copyOn('github')
const SOURCE = copyOn('tanstack-source')

function part(
  provider: SourceControlProviderId,
  answer: readonly ChangeRequestPageRow[] | 'failed',
) {
  const value: ChangeRequestHostList = {
    provider,
    host: provider === 'github' ? HOSTS.github : HOSTS['tanstack-source'],
    scope: 'host',
    capabilities: null,
    outcome:
      answer === 'failed'
        ? { ok: false, code: 'unknown', message: 'The host did not answer.' }
        : { ok: true, value: { items: answer, nextCursor: null } },
  }
  return value
}

/** Every view answers `parts` from now on, and the page reads them again. */
async function hostsAnswer(page: PageView | null, ...parts: ChangeRequestHostList[]) {
  for (const view of ['review-requested', 'mine', 'involved']) {
    host.lists.set(view, pageList(...parts))
  }
  if (page !== null) await act(() => page.client.invalidateQueries())
}

let api = hostApi()

beforeEach(() => {
  resetPage()
  api = hostApi()
  bridge.api = api
})

afterEach(() => {
  vi.restoreAllMocks()
})

/** The list's rows: their open address, and the other copy's, with which is open. */
function shownRows() {
  return rows().map((button) => [
    button.dataset.url,
    button.dataset.otherUrl ?? null,
    button.getAttribute('aria-current'),
  ])
}

describe('a synced request whose copies arrive at different times', () => {
  // Failed against pull-request-rows-focus.ts `rowProps`, which marked a row open by its own
  // address only: the joined row, opening GitHub, lost the Source copy's selection.
  it.each([
    ['GitHub first, with the GitHub copy open', [GITHUB], GITHUB.url],
    ['TanStack Source first, with the Source copy open', [SOURCE], SOURCE.url],
  ])('keeps the selection when %s', async (_case, first, selected) => {
    const provider = first[0]?.repository.provider ?? 'github'
    await hostsAnswer(null, part(provider, first))
    const page = await renderPullRequestsPage(`?request=${encodeURIComponent(selected)}`)
    await waitFor(() => expect(shownRows()).toEqual([[selected, null, 'true']]))

    await hostsAnswer(page, part('github', [GITHUB]), part('tanstack-source', [SOURCE]))

    await waitFor(() => expect(shownRows()).toEqual([[GITHUB.url, SOURCE.url, 'true']]))
    expect(page.router.state.location.search).toEqual({ request: selected })
  })

  it('parts the row again when the Source copy falls behind, and the open copy stays open', async () => {
    await hostsAnswer(null, part('github', [GITHUB]), part('tanstack-source', [SOURCE]))
    const page = await renderPullRequestsPage(`?request=${encodeURIComponent(SOURCE.url)}`)
    await waitFor(() => expect(shownRows()).toEqual([[GITHUB.url, SOURCE.url, 'true']]))

    const moved = copyOn('github', 'd83b6f1')
    await hostsAnswer(page, part('github', [moved]), part('tanstack-source', [SOURCE]))

    await waitFor(() =>
      expect(shownRows()).toEqual([
        [GITHUB.url, null, null],
        [SOURCE.url, null, 'true'],
      ]),
    )
    expect(page.router.state.location.search).toEqual({ request: SOURCE.url })
  })

  it('keeps the GitHub row and its selection when the Source host fails', async () => {
    await hostsAnswer(null, part('github', [GITHUB]), part('tanstack-source', [SOURCE]))
    const page = await renderPullRequestsPage(`?request=${encodeURIComponent(GITHUB.url)}`)
    await waitFor(() => expect(shownRows()).toEqual([[GITHUB.url, SOURCE.url, 'true']]))

    await hostsAnswer(page, part('github', [GITHUB]), part('tanstack-source', 'failed'))

    await waitFor(() => expect(shownRows()).toEqual([[GITHUB.url, null, 'true']]))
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

describe("the detail's switch between a synced request's copies", () => {
  const copyShown = () =>
    within(screen.getByRole('group', { name: 'Showing the copy on' }))
      .getAllByRole('button')
      .map((button) => [button.textContent, button.getAttribute('aria-pressed')])

  // Failed against ChangeRequestDetailSlot.tsx with no PullRequestCopySwitch: the detail named one
  // copy and offered no way to the other.
  it('shows which copy is open, and opens the other, as a new entry in the history', async () => {
    await hostsAnswer(null, part('github', [GITHUB]), part('tanstack-source', [SOURCE]))
    const page = await renderPullRequestsPage(`?request=${encodeURIComponent(GITHUB.url)}`)

    await waitFor(() =>
      expect(copyShown()).toEqual([
        ['GitHub', 'true'],
        ['TanStack Source', 'false'],
      ]),
    )
    fireEvent.click(screen.getByRole('button', { name: 'TanStack Source' }))

    await waitFor(() => expect(page.router.state.location.search).toEqual({ request: SOURCE.url }))
    expect(copyShown()).toEqual([
      ['GitHub', 'false'],
      ['TanStack Source', 'true'],
    ])
    // The detail below reads the Source copy from its own host.
    await waitFor(
      () =>
        expect(
          api.readChangeRequest.mock.calls.some(
            ([target, request]) => target.url === SOURCE.url && request === 'detail',
          ),
        ).toBe(true),
      { timeout: 5000 },
    )
    page.router.history.back()
    await waitFor(() => expect(page.router.state.location.search).toEqual({ request: GITHUB.url }))
  })

  it('has no switch for a request on one host, nor once the copies part', async () => {
    await hostsAnswer(null, part('github', [GITHUB]), part('tanstack-source', [SOURCE]))
    const page = await renderPullRequestsPage(`?request=${encodeURIComponent(GITHUB.url)}`)
    await screen.findByRole('group', { name: 'Showing the copy on' })

    await hostsAnswer(
      page,
      part('github', [GITHUB]),
      part('tanstack-source', [copyOn('tanstack-source', '05ac9e2')]),
    )

    await waitFor(() =>
      expect(screen.queryByRole('group', { name: 'Showing the copy on' })).toBeNull(),
    )
  })
})
