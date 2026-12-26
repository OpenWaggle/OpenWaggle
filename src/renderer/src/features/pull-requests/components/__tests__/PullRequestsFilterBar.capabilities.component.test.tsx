import {
  type ChangeRequestCapabilities,
  NO_CHANGE_REQUEST_CAPABILITIES,
} from '@shared/types/change-request-driver'
import type { ChangeRequestHostList } from '@shared/types/change-request-page'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PullRequestLists } from '../../hooks/usePullRequestLists'
import { NO_FILTERS } from '../../lib/pull-request-filters'
import { hostRows, pageList, pageRow } from '../../lib/__tests__/pull-requests.test-utils'
import { usePullRequestsViewStore } from '../../state/pull-requests-view-store'
import { PullRequestsFilterBar } from '../PullRequestsFilterBar'

/* "+ Filter" offers what the hosts on the page can answer, by their flags (#702, pull request 5). */

const flags = vi.hoisted(() => ({
  byHost: new Map<string, ChangeRequestCapabilities | null>(),
}))

vi.mock('../../lib/pull-request-host-capabilities', () => ({
  hostCapabilities: (part: ChangeRequestHostList) => flags.byHost.get(part.host) ?? null,
}))

vi.mock('../../hooks/useProjects', () => ({
  useProjects: (rows: readonly string[]) => ({
    paths: rows,
    label: (path: string) => path.split('/').at(-1) ?? path,
  }),
}))

/** Labels and an author, but no checks and no drafts. */
const PLAIN_HOST: ChangeRequestCapabilities = { ...NO_CHANGE_REQUEST_CAPABILITIES, labels: true }

function listsOf(...hosts: readonly string[]) {
  const read = {
    result: pageList(...hosts.map((host) => hostRows([pageRow(1)], { host }))),
    refreshing: false,
    error: null,
    readAt: 0,
  }
  const lists: PullRequestLists = {
    review: read,
    mine: read,
    involved: read,
    choice: NO_FILTERS,
    filters: {},
    refreshing: false,
    refresh: () => {},
  }
  return lists
}

function offered() {
  fireEvent.click(screen.getByRole('button', { name: 'Filter' }))
  return within(screen.getByRole('menu', { name: 'Add a filter' }))
    .getAllByRole('menuitem')
    .map((item) => item.textContent)
}

beforeEach(() => {
  flags.byHost.clear()
  usePullRequestsViewStore.setState({ tab: 'all', filters: NO_FILTERS, removedView: null })
})

describe('the filters a host can answer', () => {
  // Fails against `FILTER_CHIPS.filter((chip) => value(chip) === null && chip !== openChip)` in
  // PullRequestsFilterBar.tsx, which offered every filter whatever the hosts could say.
  it('leaves out Checks and Draft when no host on the page has checks or drafts', () => {
    flags.byHost.set('git.corp.example', PLAIN_HOST)
    render(<PullRequestsFilterBar lists={listsOf('git.corp.example')} />)

    expect(offered()).toEqual(['Project', 'Label', 'Author'])
  })

  it('offers a filter when one host of several can answer it', () => {
    flags.byHost.set('git.corp.example', PLAIN_HOST)
    flags.byHost.set('github.com', { ...PLAIN_HOST, checks: true, draftRequests: true })
    render(<PullRequestsFilterBar lists={listsOf('git.corp.example', 'github.com')} />)

    expect(offered()).toEqual(['Project', 'Checks', 'Draft', 'Label', 'Author'])
  })

  it('offers every filter for a host that does not say what it can do', () => {
    flags.byHost.set('git.corp.example', PLAIN_HOST)
    render(<PullRequestsFilterBar lists={listsOf('git.corp.example', 'src.corp.example')} />)

    expect(offered()).toEqual(['Project', 'Checks', 'Draft', 'Label', 'Author'])
  })

  it('keeps a filter that is on, such as a saved view’s, so it can be cleared', () => {
    flags.byHost.set('git.corp.example', PLAIN_HOST)
    usePullRequestsViewStore.setState({ filters: { ...NO_FILTERS, draft: true } })
    render(<PullRequestsFilterBar lists={listsOf('git.corp.example')} />)

    fireEvent.click(screen.getByRole('button', { name: 'Clear the Draft filter' }))
    expect(usePullRequestsViewStore.getState().filters.draft).toBeNull()
    expect(offered()).toEqual(['Project', 'Label', 'Author'])
  })
})
