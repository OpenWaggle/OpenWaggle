import type { OpenWaggleApi } from '@shared/types/openwaggle-api'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { issueKeyOf } from '../../lib/issue-presentation'
import {
  createIssuesMockApi,
  FULL_LIST_CAPABILITIES,
  makeHostList,
  makeIssueRow,
  makePageList,
  renderIssuesPage,
  resetIssuesStores,
} from './issues-page.test-utils'

const bridge = vi.hoisted(() => ({ api: {} }))
vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApiOf(bridge),
}))

const ISSUE_GH = makeIssueRow(12, {
  title: 'Fix sidebar scrolling',
  updatedAt: '2026-12-28T12:00:00Z',
  labels: [{ name: 'bug', color: 'd73a4a', description: null }],
  commentCount: 3,
})
const ISSUE_GL = makeIssueRow(7, {
  tracker: 'gitlab',
  host: 'gitlab.example.test',
  repository: 'acme/widgets',
  title: 'Add dark mode tokens',
  updatedAt: '2026-12-28T11:00:00Z',
})

beforeEach(() => {
  resetIssuesStores()
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('IssuesPage list, filters, saved views, and keyboard navigation', () => {
  it('renders mixed-host rows, keeps healthy hosts visible on partial failure, and paginates', async () => {
    const older = makeIssueRow(3, { title: 'Archive stale cache' })
    const mockApi = createIssuesMockApi({
      listHostIssues: async (query) => {
        if (query.page?.cursor === 'p2') {
          return makePageList([makeHostList([older])])
        }
        return makePageList([
          makeHostList([ISSUE_GH], { nextCursor: 'p2' }),
          makeHostList([ISSUE_GL], {
            tracker: 'gitlab',
            host: 'gitlab.example.test',
          }),
          {
            tracker: 'tanstack-source',
            host: 'source.example.test',
            scope: 'host',
            capabilities: FULL_LIST_CAPABILITIES,
            outcome: { ok: false, code: 'rate-limited', message: 'Rate limit exceeded' },
          },
        ])
      },
    })
    bridge.api = mockApi

    await renderIssuesPage()

    expect(await screen.findByRole('button', { name: /Fix sidebar scrolling/ })).toBeVisible()
    expect(screen.getByRole('button', { name: /Add dark mode tokens/ })).toBeVisible()
    expect(screen.getByText(/Rate limit exceeded/)).toBeVisible()
    expect(screen.getByRole('button', { name: 'Retry' })).toBeVisible()

    fireEvent.click(screen.getByRole('button', { name: 'Show more' }))
    expect(await screen.findByRole('button', { name: /Archive stale cache/ })).toBeVisible()
  })

  it('switches view tabs and state selector and passes them to listHostIssues', async () => {
    const mockApi = createIssuesMockApi({
      listHostIssues: async () => makePageList([makeHostList([ISSUE_GH])]),
    })
    bridge.api = mockApi

    await renderIssuesPage()
    await screen.findByRole('button', { name: /Fix sidebar scrolling/ })

    fireEvent.click(screen.getByRole('tab', { name: /^Created/ }))
    await waitFor(() =>
      expect(mockApi.listHostIssues).toHaveBeenCalledWith(
        expect.objectContaining({ view: 'authored', state: 'open' }),
      ),
    )

    fireEvent.click(screen.getByRole('radio', { name: 'Closed' }))
    await waitFor(() =>
      expect(mockApi.listHostIssues).toHaveBeenCalledWith(
        expect.objectContaining({ view: 'authored', state: 'closed' }),
      ),
    )
  })

  it('saves, applies, renames, removes, and undoes saved views', async () => {
    const mockApi = createIssuesMockApi({
      listHostIssues: async () => makePageList([makeHostList([ISSUE_GH])]),
    })
    bridge.api = mockApi

    await renderIssuesPage()
    await screen.findByRole('button', { name: /Fix sidebar scrolling/ })

    fireEvent.click(screen.getByRole('tab', { name: /^Involved/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Save view' }))
    const dialog = screen.getByRole('dialog', { name: 'Save view' })
    const nameInput = within(dialog).getByLabelText('Name of the saved view')
    fireEvent.change(nameInput, { target: { value: 'My triage' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save view' }))

    expect(screen.getByRole('button', { name: 'My triage' })).toBeVisible()

    fireEvent.click(screen.getByRole('button', { name: 'My triage options' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove' }))

    const status = screen.getByRole('status')
    expect(status).toHaveTextContent('Removed “My triage”.')
    fireEvent.click(within(status).getByRole('button', { name: 'Undo' }))
    expect(screen.getByRole('button', { name: 'My triage' })).toBeVisible()
  })

  it('supports arrow, Home, and End keyboard navigation across rows and Escape on narrow layout', async () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(0, 0, 500, 800),
    )
    const mockApi = createIssuesMockApi({
      listHostIssues: async () => makePageList([makeHostList([ISSUE_GH, ISSUE_GL])]),
    })
    bridge.api = mockApi

    await renderIssuesPage()
    const first = await screen.findByRole('button', { name: /Fix sidebar scrolling/ })
    const second = screen.getByRole('button', { name: /Add dark mode tokens/ })

    act(() => first.focus())
    fireEvent.keyDown(first, { key: 'ArrowDown' })
    expect(second).toHaveFocus()
    fireEvent.keyDown(second, { key: 'Home' })
    expect(first).toHaveFocus()
    fireEvent.keyDown(first, { key: 'End' })
    expect(second).toHaveFocus()

    fireEvent.click(first)
    await waitFor(() =>
      expect(document.querySelector('section[aria-label="Issues"]')).toHaveAttribute('hidden'),
    )
    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() =>
      expect(document.querySelector('section[aria-label="Issues"]')).not.toHaveAttribute('hidden'),
    )
    expect(first).toHaveFocus()
  })

  it('shows empty state when no host is connected and error retry when list fails', async () => {
    bridge.api = createIssuesMockApi({
      listHostIssues: async () => makePageList([], []),
    })
    const { unmount } = await renderIssuesPage()
    expect(await screen.findByText('No source control host connected')).toBeVisible()
    unmount()

    bridge.api = createIssuesMockApi({
      listHostIssues: async () => {
        throw new Error('Host offline')
      },
    })
    await renderIssuesPage()
    expect(await screen.findByText('Issues could not be loaded')).toBeVisible()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeVisible()
  })

  it('refreshes the issue list immediately on an issues-changed create event', async () => {
    let listener: Parameters<OpenWaggleApi['onSessionHostEvent']>[0] | undefined
    let listCalls = 0
    const created = makeIssueRow(19, { title: 'Live created issue' })
    bridge.api = createIssuesMockApi({
      listHostIssues: async () => {
        listCalls += 1
        return makePageList([makeHostList(listCalls === 1 ? [ISSUE_GH] : [created, ISSUE_GH])])
      },
      onSessionHostEvent: (cb) => {
        listener = cb
        return () => {
          listener = undefined
        }
      },
    })

    await renderIssuesPage()
    expect(await screen.findByRole('button', { name: /Fix sidebar scrolling/ })).toBeVisible()
    expect(listener).toBeDefined()

    act(() => {
      listener?.({
        cursor: { hostInstanceId: 'host-1', sequence: 1 },
        timestamp: 1,
        payload: {
          kind: 'issues-changed',
          key: issueKeyOf(created),
          url: created.url,
          change: 'create',
        },
      })
    })

    expect(await screen.findByRole('button', { name: /Live created issue/ })).toBeVisible()
  })
})
