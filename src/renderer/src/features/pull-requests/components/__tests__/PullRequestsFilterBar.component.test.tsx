import { fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PullRequestLists } from '../../hooks/usePullRequestLists'
import { NO_FILTERS } from '../../lib/pull-request-filters'
import { hostRows, pageList, pageRow } from '../../lib/__tests__/pull-requests.test-utils'
import { usePullRequestsViewStore } from '../../state/pull-requests-view-store'
import { PullRequestsFilterBar } from '../PullRequestsFilterBar'
import { NO_SYNCED_COPIES } from '../../lib/pull-request-synced-rows'

vi.mock('../../hooks/useProjects', () => ({
  useProjects: (rows: readonly string[]) => ({
    paths: rows,
    label: (path: string) => path.split('/').at(-1) ?? path,
  }),
}))

const read = {
  result: pageList(
    hostRows([pageRow(1, { author: 'octo', labels: [{ name: 'bug' }, { name: 'ui' }] })]),
  ),
  refreshing: false,
  error: null,
  readAt: 0,
  pendingHosts: [],
  cachedAt: null,
}
const LISTS: PullRequestLists = {
  review: read,
  mine: read,
  involved: read,
  copies: NO_SYNCED_COPIES,
  choice: NO_FILTERS,
  filters: {},
  refreshing: false,
  refresh: () => {},
}

const filters = () => usePullRequestsViewStore.getState().filters
const addFilter = () => screen.getByRole('button', { name: 'Filter' })
/** The filter row's buttons with words, in order: a chip's clear control has none. */
const chips = () =>
  within(screen.getByRole('group', { name: 'Filters' }))
    .getAllByRole('button')
    .flatMap((button) => (button.textContent === '' ? [] : [button.textContent]))

/** Opens a filter: its own chip for Project, Checks and Label, "+ Filter"'s menu for the others. */
function choose(filter: string) {
  if (['Project', 'Checks', 'Label'].includes(filter)) {
    fireEvent.click(screen.getByRole('button', { name: filter }))
    return
  }
  fireEvent.click(addFilter())
  fireEvent.click(
    within(screen.getByRole('menu', { name: 'Add a filter' })).getByRole('menuitem', {
      name: filter,
    }),
  )
}

beforeEach(() => {
  usePullRequestsViewStore.setState({
    tab: 'all',
    filters: NO_FILTERS,
    search: '',
    removedView: null,
  })
})

describe('the search box above the filters', () => {
  it('sits above the filter chips and keeps what is typed in the page’s state, as it is typed', () => {
    render(<PullRequestsFilterBar lists={LISTS} />)

    const box = screen.getByRole('textbox', { name: 'Search pull requests' })
    expect(box).toHaveAttribute('placeholder', 'Search pull requests…')
    // The box comes before the filter chips in the group.
    const project = screen.getByRole('button', { name: 'Project' })
    expect(box.compareDocumentPosition(project) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    fireEvent.change(box, { target: { value: 'parser' } })

    expect(usePullRequestsViewStore.getState().search).toBe('parser')
    expect(box).toHaveValue('parser')
  })

  it('clears with its own control, shown only once something is typed', () => {
    render(<PullRequestsFilterBar lists={LISTS} />)

    expect(screen.queryByRole('button', { name: 'Clear search' })).toBeNull()
    fireEvent.change(screen.getByRole('textbox', { name: 'Search pull requests' }), {
      target: { value: 'octo' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }))

    expect(usePullRequestsViewStore.getState().search).toBe('')
    expect(screen.queryByRole('button', { name: 'Clear search' })).toBeNull()
  })
})

describe('the filters under the tabs (story 36)', () => {
  it('has one quiet chip for Project, Checks and Label while nothing is set, and "+ Filter" for the rest', () => {
    render(<PullRequestsFilterBar lists={LISTS} />)

    expect(chips()).toEqual(['Project', 'Checks', 'Label', 'Filter'])
    expect(screen.queryByRole('button', { name: /Clear all/ })).toBeNull()
    fireEvent.click(addFilter())
    expect(
      within(screen.getByRole('menu', { name: 'Add a filter' }))
        .getAllByRole('menuitem')
        .map((item) => item.textContent),
    ).toEqual(['Draft', 'Author'])
  })

  it('opens a chip’s choices, and shows the choice as a solid chip in the same place', () => {
    render(<PullRequestsFilterBar lists={LISTS} />)

    choose('Checks')
    const menu = screen.getByRole('menu', { name: 'Checks' })
    fireEvent.click(within(menu).getByRole('menuitemradio', { name: 'Failing' }))

    expect(filters().checks).toBe('failing')
    expect(screen.getByRole('button', { name: 'Checks: Failing' })).toHaveFocus()
    expect(screen.getByRole('button', { name: 'Clear the Checks filter' })).toBeTruthy()
    expect(chips()).toEqual(['Project', 'Checks: Failing', 'Label', 'Filter'])
  })

  it('leaves a chip closed without a value quiet, and returns focus to it', () => {
    render(<PullRequestsFilterBar lists={LISTS} />)

    choose('Checks')
    fireEvent.keyDown(screen.getByRole('menu', { name: 'Checks' }), { key: 'Escape' })

    expect(chips()).toEqual(['Project', 'Checks', 'Label', 'Filter'])
    expect(screen.getByRole('button', { name: 'Checks' })).toHaveFocus()
    expect(filters()).toEqual(NO_FILTERS)
  })

  it('drops a Draft chosen from "+ Filter" closed without a value, and returns focus to "+ Filter"', () => {
    render(<PullRequestsFilterBar lists={LISTS} />)

    choose('Draft')
    fireEvent.keyDown(screen.getByRole('menu', { name: 'Draft' }), { key: 'Escape' })

    expect(screen.queryByRole('button', { name: /^Draft/ })).toBeNull()
    expect(addFilter()).toHaveFocus()
    expect(filters()).toEqual(NO_FILTERS)
  })

  it('takes a typed value, with the loaded rows’ values as suggestions', () => {
    render(<PullRequestsFilterBar lists={LISTS} />)

    choose('Label')
    const dialog = screen.getByRole('dialog', { name: 'Label' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'ui' }))

    expect(filters().label).toBe('ui')
    expect(screen.getByRole('button', { name: 'Label: ui' })).toBeTruthy()
  })

  it('clears one filter from its chip, which stays as the quiet one, and offers Clear all from two', () => {
    usePullRequestsViewStore.setState({
      filters: { ...NO_FILTERS, checks: 'passing', author: 'octo' },
    })
    render(<PullRequestsFilterBar lists={LISTS} />)
    expect(chips()).toEqual([
      'Project',
      'Checks: Passing',
      'Label',
      'Author: octo',
      'Filter',
      'Clear all',
    ])

    fireEvent.click(screen.getByRole('button', { name: 'Clear the Checks filter' }))
    expect(filters()).toEqual({ ...NO_FILTERS, author: 'octo' })
    expect(screen.getByRole('button', { name: 'Checks' })).toHaveFocus()
    // One left: its own control clears it.
    expect(screen.queryByRole('button', { name: 'Clear all' })).toBeNull()
  })

  it('clears every filter, the host’s too, from Clear all', () => {
    usePullRequestsViewStore.setState({
      filters: { ...NO_FILTERS, host: 'github.com', author: 'octo' },
    })
    render(<PullRequestsFilterBar lists={LISTS} />)

    fireEvent.click(screen.getByRole('button', { name: 'Clear all' }))

    expect(filters()).toEqual(NO_FILTERS)
    expect(screen.getByRole('button', { name: 'Project' })).toHaveFocus()
  })

  it('reopens a set filter’s choices from its chip, and changes it', () => {
    usePullRequestsViewStore.setState({ filters: { ...NO_FILTERS, draft: true } })
    render(<PullRequestsFilterBar lists={LISTS} />)

    fireEvent.click(screen.getByRole('button', { name: 'Draft: Drafts only' }))
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'No drafts' }))

    expect(filters().draft).toBe(false)
    expect(screen.getByRole('button', { name: 'Draft: No drafts' })).toHaveFocus()
  })
})
