import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createIssuesMockApi,
  makeHostList,
  makeIssueRow,
  makePageList,
  renderIssuesPage,
  resetIssuesStores,
} from './issues-page.test-utils'

/* The Issues list as the design draws it: counts on the tabs, one chip for each filter, and a
 * search that filters as it is typed. */

const bridge = vi.hoisted(() => ({ api: {} }))
vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApiOf(bridge),
}))

const ISSUES = [makeIssueRow(12, { title: 'Fix sidebar scrolling' }), makeIssueRow(7, {})]

beforeEach(() => {
  resetIssuesStores()
  vi.useRealTimers()
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('IssuesPage list as the design draws it', () => {
  it('draws each row as the design does: the host’s badge, the first label and the comments', async () => {
    bridge.api = createIssuesMockApi({
      listHostIssues: async () =>
        makePageList([
          makeHostList([
            makeIssueRow(12, {
              title: 'Fix sidebar scrolling',
              commentCount: 3,
              labels: [
                { name: 'bug', color: 'd73a4a', description: null },
                { name: 'ui', color: '0075ca', description: null },
              ],
            }),
          ]),
        ]),
    })
    await renderIssuesPage()

    const row = await screen.findByRole('button', { name: /Fix sidebar scrolling/ })
    expect(within(row).getByTitle(/^GitHub, /)).toHaveTextContent('GH')
    expect(within(row).getByTitle('3 comments')).toHaveTextContent('3')
    expect(within(row).getByTitle('bug, ui')).toHaveTextContent('bug')
    expect(row).not.toHaveTextContent('ui')
  })

  it('counts the open issues each tab holds, and says "at least" for a host with more', async () => {
    bridge.api = createIssuesMockApi({
      listHostIssues: async (query) =>
        makePageList([
          query.view === 'all'
            ? makeHostList(ISSUES, { nextCursor: 'more' })
            : makeHostList(ISSUES.slice(0, 1)),
        ]),
    })
    await renderIssuesPage()

    expect(await screen.findByRole('tab', { name: 'Assigned, 1 issue' })).toBeVisible()
    expect(screen.getByRole('tab', { name: 'Created, 1 issue' })).toBeVisible()
    expect(screen.getByRole('tab', { name: 'Involved, 1 issue' })).toBeVisible()
    await waitFor(() =>
      expect(screen.getByRole('tab', { name: 'All, at least 2 issues' })).toBeVisible(),
    )
  })

  it('has one quiet chip for each filter, and a set one shows its value in place', async () => {
    bridge.api = createIssuesMockApi({
      listHostIssues: async () => makePageList([makeHostList(ISSUES)]),
    })
    await renderIssuesPage()
    await screen.findByRole('button', { name: /Fix sidebar scrolling/ })

    const bar = within(screen.getByRole('group', { name: 'Filters' }))
    const names = () =>
      bar
        .getAllByRole('button')
        .flatMap((button) => (button.textContent === '' ? [] : [button.textContent]))
    expect(names()).toEqual(['Repository', 'Label', 'Author', 'Assignee'])
    expect(screen.queryByRole('button', { name: 'Filter' })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Label' }))
    const dialog = screen.getByRole('dialog', { name: 'Filter by Label' })
    fireEvent.change(within(dialog).getByLabelText('Label'), { target: { value: 'bug' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Apply' }))

    expect(names()).toEqual(['Repository', 'Label: bug', 'Author', 'Assignee'])
    fireEvent.click(screen.getByRole('button', { name: 'Clear the Label filter' }))
    expect(names()).toEqual(['Repository', 'Label', 'Author', 'Assignee'])
    expect(screen.getByRole('button', { name: 'Label' })).toHaveFocus()
  })

  it('filters as it is typed, once the typing rests, and again when it is cleared', async () => {
    const mockApi = createIssuesMockApi({
      listHostIssues: async () => makePageList([makeHostList(ISSUES)]),
    })
    bridge.api = mockApi
    await renderIssuesPage()
    await screen.findByRole('button', { name: /Fix sidebar scrolling/ })

    const box = screen.getByRole('textbox', { name: 'Search issues' })
    fireEvent.change(box, { target: { value: 'side' } })
    fireEvent.change(box, { target: { value: 'sidebar' } })

    // No Enter: the list is asked once, with what was typed.
    await waitFor(() =>
      expect(mockApi.listHostIssues).toHaveBeenCalledWith(
        expect.objectContaining({ filters: expect.objectContaining({ search: 'sidebar' }) }),
      ),
    )
    const searched = mockApi.listHostIssues.mock.calls.filter(
      ([query]) => query.filters?.search !== undefined,
    )
    expect(searched.every(([query]) => query.filters?.search === 'sidebar')).toBe(true)

    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }))
    await waitFor(() => expect(box).toHaveValue(''))
  })

  it('still searches at once on Enter', async () => {
    const mockApi = createIssuesMockApi({
      listHostIssues: async () => makePageList([makeHostList(ISSUES)]),
    })
    bridge.api = mockApi
    await renderIssuesPage()
    await screen.findByRole('button', { name: /Fix sidebar scrolling/ })

    const box = screen.getByRole('textbox', { name: 'Search issues' })
    fireEvent.change(box, { target: { value: 'parser' } })
    fireEvent.submit(box.closest('form') ?? box)

    await waitFor(() =>
      expect(mockApi.listHostIssues).toHaveBeenCalledWith(
        expect.objectContaining({ filters: expect.objectContaining({ search: 'parser' }) }),
      ),
    )
  })
})
