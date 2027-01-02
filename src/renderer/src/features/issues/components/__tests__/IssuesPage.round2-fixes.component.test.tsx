import type { IssueSectionRead } from '@shared/types/issue-page'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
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

const bridge = vi.hoisted(() => ({ api: {} }))
vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApiOf(bridge),
}))

const ISSUE_1 = makeIssueRow(1, { title: 'Page one issue' })
const ISSUE_2 = makeIssueRow(2, { title: 'Page two issue' })

beforeEach(() => {
  resetIssuesStores()
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('IssuesPage round 2 review regressions', () => {
  it('refuses http:// Markdown images immediately without calling readIssue and surfaces IPC rejections', async () => {
    const detail = makeIssueDetail(1, {
      body: [
        '![Insecure](http://example.test/pic.png)',
        '![Rejected](https://github.com/acme/widgets/assets/fail.png)',
      ].join('\n\n'),
    })
    const imageSources: string[] = []
    const mockApi = createIssuesMockApi({
      listHostIssues: async () => makePageList([makeHostList([ISSUE_1])]),
      readIssue: async (_target, section) => {
        if (section === 'detail') {
          const read: IssueSectionRead = {
            section: 'detail',
            outcome: { ok: true, value: makePageDetail(detail) },
          }
          return read
        }
        if (typeof section === 'object' && section.section === 'image') {
          imageSources.push(section.source)
          throw new Error('IPC bridge closed')
        }
        throw new Error('Comments channel offline')
      },
    })
    bridge.api = mockApi

    await renderIssuesPage(`?issue=${encodeURIComponent(ISSUE_1.url)}`)

    expect(await screen.findByText('[Image: Insecure]')).toBeVisible()
    expect(await screen.findByText('[Image: Rejected]')).toBeVisible()
    expect(await screen.findByText('Comments channel offline')).toBeVisible()
    expect(imageSources).toEqual(['https://github.com/acme/widgets/assets/fail.png'])
  })

  it('keeps page 1 row tabbable after switching tabs away from an expanded page 2', async () => {
    const mockApi = createIssuesMockApi({
      listHostIssues: async (query) => {
        if (query.page?.cursor === 'p2') {
          return makePageList([makeHostList([ISSUE_2])])
        }
        return makePageList([makeHostList([ISSUE_1], { nextCursor: 'p2' })])
      },
    })
    bridge.api = mockApi

    await renderIssuesPage()
    const row1 = await screen.findByRole('button', { name: /Page one issue/ })
    expect(row1).toHaveAttribute('tabindex', '0')

    fireEvent.click(screen.getByRole('button', { name: 'Show more' }))
    const row2 = await screen.findByRole('button', { name: /Page two issue/ })
    act(() => row2.focus())
    await waitFor(() => expect(row2).toHaveAttribute('tabindex', '0'))

    // Switch tab to Created and back to Assigned: page 2 is no longer expanded so row 1 is tabStop.
    fireEvent.click(screen.getByRole('tab', { name: /^Created/ }))
    fireEvent.click(screen.getByRole('tab', { name: /^Assigned/ }))
    const row1After = await screen.findByRole('button', { name: /Page one issue/ })
    expect(screen.queryByRole('button', { name: /Page two issue/ })).toBeNull()
    expect(row1After).toHaveAttribute('tabindex', '0')
  })

  it('renders Undo outside the truncated span when removing a saved view and clears optimistic reaction state', async () => {
    const detail = makeIssueDetail(1, {
      title: ISSUE_1.title,
      reactions: [{ content: 'thumbs-up', count: 1, viewerHasReacted: false }],
    })
    const mockApi = createIssuesMockApi({
      listHostIssues: async () => makePageList([makeHostList([ISSUE_1])]),
      readIssue: async (_target, section) => {
        if (section === 'detail') {
          return { section: 'detail', outcome: { ok: true, value: makePageDetail(detail) } }
        }
        return {
          section: 'comments',
          outcome: { ok: true, value: { items: [], nextCursor: null, totalCount: 0 } },
        }
      },
      writeIssue: async () => ({ status: 'done' }),
    })
    bridge.api = mockApi

    await renderIssuesPage(`?issue=${encodeURIComponent(ISSUE_1.url)}`)
    await screen.findByRole('heading', { name: /Page one issue/ })

    // Save then remove a saved view and check Undo is a direct child of the status row, not inside truncate span.
    fireEvent.click(screen.getByRole('button', { name: 'Save view' }))
    const dialog = screen.getByRole('dialog', { name: 'Save view' })
    fireEvent.change(within(dialog).getByLabelText('Name of the saved view'), {
      target: { value: 'Very long triage view name for testing truncation' },
    })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save view' }))

    fireEvent.click(
      screen.getByRole('button', {
        name: 'Very long triage view name for testing truncation options',
      }),
    )
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove' }))
    const status = screen.getByText(/^Removed/).parentElement
    if (status === null) throw new Error('The removal line is missing')
    const undoBtn = within(status).getByRole('button', { name: 'Undo' })
    expect(undoBtn.closest('span.truncate')).toBeNull()
    expect(undoBtn.parentElement).toBe(status)

    // Clicking reaction writes and clears optimistic state in finally so server count (1) is shown again.
    const reactionBtn = screen.getByRole('button', { name: 'Thumbs up, 1' })
    fireEvent.click(reactionBtn)
    await waitFor(() =>
      expect(mockApi.writeIssue).toHaveBeenCalledWith(
        { url: ISSUE_1.url },
        { action: 'react', content: 'thumbs-up', reacted: true },
      ),
    )
    await waitFor(() => expect(screen.getByRole('button', { name: 'Thumbs up, 1' })).toBeVisible())
  })
})
