import type { IssueSectionRead } from '@shared/types/issue-page'
import { screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createIssuesMockApi,
  makeHostList,
  makeIssueDetail,
  makeIssueRow,
  makePageDetail,
  makePageList,
  renderIssuesPage,
  resetIssuesStores,
} from './issues-page.test-utils'

/* The issue detail as the design draws it: the actions on one line, then Assignee, Labels and
 * Sessions on one line, then the description. */

const bridge = vi.hoisted(() => ({ api: {} }))
vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApiOf(bridge),
}))

const DETAIL = makeIssueDetail(42, {
  title: 'Improve issue filter UX',
  body: 'Initial issue body content.',
  labels: [{ name: 'enhancement', color: 'a2eeef', description: 'New feature' }],
  assignees: [{ login: 'mona', name: 'Mona', avatarUrl: null }],
})
const ROW = makeIssueRow(42, { title: DETAIL.title })

beforeEach(() => {
  resetIssuesStores()
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('IssueDetail as the design draws it', () => {
  it('has Work on this, Close issue, Watch, the host and ⋯ in that order, then the facts on one line', async () => {
    bridge.api = createIssuesMockApi({
      listHostIssues: async () => makePageList([makeHostList([ROW])]),
      readIssue: async (_target, section) => {
        const read: IssueSectionRead =
          section === 'detail'
            ? { section: 'detail', outcome: { ok: true, value: makePageDetail(DETAIL) } }
            : {
                section: 'comments',
                outcome: { ok: true, value: { items: [], nextCursor: null, totalCount: 0 } },
              }
        return read
      },
    })
    await renderIssuesPage(`?issue=${encodeURIComponent(ROW.url)}`)

    const header = (
      await screen.findByRole('heading', { name: /Improve issue filter UX/ })
    ).closest('header')
    if (header === null) throw new Error('The issue header is missing')
    const bar = within(header)
    const actions = bar
      .getAllByRole('button')
      .map((button) => button.getAttribute('aria-label') ?? button.textContent)
      .filter((name) =>
        ['Work on this', 'Close issue', 'Watch', 'Open on GitHub', 'More issue actions'].some(
          (wanted) => name?.includes(wanted),
        ),
      )
    expect(actions.map((name) => name?.replace(/^.*?(Work on this)/, '$1'))).toEqual([
      'Work on this',
      'Close issue',
      'Watch',
      'Open on GitHub',
      'More issue actions',
    ])
    // Assignee, Labels and Sessions share one line.
    const assignee = bar.getByText('Assignee')
    const labels = bar.getByText('Labels')
    const sessions = bar.getByText('Sessions')
    expect(assignee.parentElement?.parentElement).toBe(labels.parentElement?.parentElement)
    expect(assignee.parentElement?.parentElement).toBe(sessions.parentElement?.parentElement)
    expect(bar.getByText('mona')).toBeVisible()
  })
})
