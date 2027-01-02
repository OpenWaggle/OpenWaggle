import type { ChangeRequestListCapabilities } from '@shared/types/change-request-page'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PullRequestLists } from '../../hooks/usePullRequestLists'
import { NO_FILTERS } from '../../lib/pull-request-filters'
import { hostRows, pageList, pageRow } from '../../lib/__tests__/pull-requests.test-utils'
import { usePullRequestsViewStore } from '../../state/pull-requests-view-store'
import { PullRequestsFilterBar } from '../PullRequestsFilterBar'
import { NO_SYNCED_COPIES } from '../../lib/pull-request-synced-rows'

/* "+ Filter" offers what the hosts on the page can answer, by their flags (#702, pull request 5). */

/** Each host's flags as the Host's list sends them; a host left out sends null. */
const flagsByHost = new Map<string, ChangeRequestListCapabilities>()

vi.mock('../../hooks/useProjects', () => ({
  useProjects: (rows: readonly string[]) => ({
    paths: rows,
    label: (path: string) => path.split('/').at(-1) ?? path,
  }),
}))

/** Labels and an author, but no checks and no drafts. */
const PLAIN_HOST: ChangeRequestListCapabilities = {
  listStates: ['open'],
  hostWideList: true,
  hostListFilters: [],
  checks: false,
  draftRequests: false,
  labels: true,
}

function listsOf(...hosts: readonly string[]) {
  const read = {
    result: pageList(
      ...hosts.map((host) => ({
        ...hostRows([pageRow(1)], { host }),
        capabilities: flagsByHost.get(host) ?? null,
      })),
    ),
    refreshing: false,
    error: null,
    readAt: 0,
    pendingHosts: [],
    cachedAt: null,
  }
  const lists: PullRequestLists = {
    review: read,
    mine: read,
    involved: read,
    copies: NO_SYNCED_COPIES,
    choice: NO_FILTERS,
    filters: {},
    refreshing: false,
    refresh: () => {},
  }
  return lists
}

/** Every filter the bar offers: the chips it has for them, then the "+ Filter" menu's. */
function offered() {
  const bar = within(screen.getByRole('group', { name: 'Filters' }))
  const chips = bar
    .getAllByRole('button')
    .flatMap((button) => (button.textContent === '' ? [] : [button.textContent]))
    .filter((name) => name !== 'Filter' && name !== 'Clear all')
  const add = screen.queryByRole('button', { name: 'Filter' })
  if (add === null) return chips
  fireEvent.click(add)
  const menu = within(screen.getByRole('menu', { name: 'Add a filter' }))
    .getAllByRole('menuitem')
    .map((item) => item.textContent)
  return [...chips, ...menu]
}

beforeEach(() => {
  flagsByHost.clear()
  usePullRequestsViewStore.setState({ tab: 'all', filters: NO_FILTERS, removedView: null })
})

describe('the filters a host can answer', () => {
  // Fails against a bar that offered every filter whatever the hosts could say.
  it('leaves out Checks and Draft when no host on the page has checks or drafts', () => {
    flagsByHost.set('git.corp.example', PLAIN_HOST)
    render(<PullRequestsFilterBar lists={listsOf('git.corp.example')} />)

    expect(offered()).toEqual(['Project', 'Label', 'Author'])
  })

  it('offers a filter when one host of several can answer it', () => {
    flagsByHost.set('git.corp.example', PLAIN_HOST)
    flagsByHost.set('github.com', { ...PLAIN_HOST, checks: true, draftRequests: true })
    render(<PullRequestsFilterBar lists={listsOf('git.corp.example', 'github.com')} />)

    expect(offered()).toEqual(['Project', 'Checks', 'Label', 'Draft', 'Author'])
  })

  it('offers every filter for a host that does not say what it can do', () => {
    flagsByHost.set('git.corp.example', PLAIN_HOST)
    render(<PullRequestsFilterBar lists={listsOf('git.corp.example', 'src.corp.example')} />)

    expect(offered()).toEqual(['Project', 'Checks', 'Label', 'Draft', 'Author'])
  })

  it('keeps a filter that is on, such as a saved view’s, so it can be cleared', () => {
    flagsByHost.set('git.corp.example', PLAIN_HOST)
    usePullRequestsViewStore.setState({ filters: { ...NO_FILTERS, draft: true } })
    render(<PullRequestsFilterBar lists={listsOf('git.corp.example')} />)

    fireEvent.click(screen.getByRole('button', { name: 'Clear the Draft filter' }))
    expect(usePullRequestsViewStore.getState().filters.draft).toBeNull()
    expect(offered()).toEqual(['Project', 'Label', 'Author'])
  })

  // TanStack Source's rows do not say how their checks stand: the Host sends `checks: false`
  // for it (change-request-page-list.ts), though a request's Checks tab works.
  it('leaves Checks out with TanStack Source alone, and keeps a saved Checks filter to clear', () => {
    flagsByHost.set('source.tanstack.com', { ...PLAIN_HOST, draftRequests: true })
    usePullRequestsViewStore.setState({ filters: { ...NO_FILTERS, checks: 'failing' } })
    render(<PullRequestsFilterBar lists={listsOf('source.tanstack.com')} />)

    fireEvent.click(screen.getByRole('button', { name: 'Clear the Checks filter' }))
    expect(usePullRequestsViewStore.getState().filters.checks).toBeNull()
    expect(offered()).toEqual(['Project', 'Label', 'Draft', 'Author'])
  })
})
