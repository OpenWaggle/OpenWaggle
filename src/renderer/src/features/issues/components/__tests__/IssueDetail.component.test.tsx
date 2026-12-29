import type { IssueSectionRead } from '@shared/types/issue-page'
import { NO_ISSUE_CAPABILITIES } from '@shared/types/issue-tracker'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createIssuesMockApi,
  makeComment,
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

const DETAIL = makeIssueDetail(42, {
  title: 'Improve issue filter UX',
  body: 'Initial issue body content.',
  commentCount: 2,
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

describe('IssueDetail view, editing, state changes, comments, labels, and assignees', () => {
  it('supports editing title, body, comments, state reasons, labels, and assignees', async () => {
    const mockApi = createIssuesMockApi({
      listHostIssues: async () => makePageList([makeHostList([ROW])]),
      readIssue: async (_target, section) => {
        if (section === 'detail') {
          const read: IssueSectionRead = {
            section: 'detail',
            outcome: { ok: true, value: makePageDetail(DETAIL) },
          }
          return read
        }
        if (section === 'label-candidates') {
          const read: IssueSectionRead = {
            section: 'label-candidates',
            outcome: {
              ok: true,
              value: {
                items: [
                  { name: 'bug', color: 'd73a4a', description: 'Bug' },
                  { name: 'enhancement', color: 'a2eeef', description: 'New feature' },
                ],
              },
            },
          }
          return read
        }
        if (section === 'assignee-candidates') {
          const read: IssueSectionRead = {
            section: 'assignee-candidates',
            outcome: {
              ok: true,
              value: {
                items: [
                  { login: 'mona', name: 'Mona', avatarUrl: null },
                  { login: 'alex', name: 'Alex', avatarUrl: null },
                ],
              },
            },
          }
          return read
        }
        if (typeof section === 'object' && section.section === 'comments') {
          if (section.cursor === 'c2') {
            const read: IssueSectionRead = {
              section: 'comments',
              outcome: {
                ok: true,
                value: {
                  items: [makeComment('c-2', { body: 'Second page comment' })],
                  nextCursor: null,
                  totalCount: 2,
                },
              },
            }
            return read
          }
          const read: IssueSectionRead = {
            section: 'comments',
            outcome: {
              ok: true,
              value: {
                items: [makeComment('c-1', { body: 'First comment text' })],
                nextCursor: 'c2',
                totalCount: 2,
              },
            },
          }
          return read
        }
        const read: IssueSectionRead = {
          section: 'comments',
          outcome: { ok: true, value: { items: [], nextCursor: null, totalCount: 0 } },
        }
        return read
      },
    })
    bridge.api = mockApi

    await renderIssuesPage(`?issue=${encodeURIComponent(ROW.url)}`)

    expect(await screen.findByRole('heading', { name: /Improve issue filter UX/ })).toBeVisible()
    expect(screen.getByText('Initial issue body content.')).toBeVisible()
    expect(await screen.findByText('First comment text')).toBeVisible()

    // Edit title
    fireEvent.click(screen.getByRole('button', { name: 'Edit title' }))
    fireEvent.change(screen.getByLabelText('Issue title'), {
      target: { value: 'Updated issue title' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(mockApi.writeIssue).toHaveBeenCalledWith(
        { url: ROW.url },
        { action: 'update', title: 'Updated issue title' },
      ),
    )

    // Close as not planned
    fireEvent.click(screen.getByRole('button', { name: 'Close issue' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Close as not planned' }))
    await waitFor(() =>
      expect(mockApi.writeIssue).toHaveBeenCalledWith(
        { url: ROW.url },
        { action: 'set-state', state: 'closed', stateReason: 'not-planned' },
      ),
    )

    // Toggle a label
    fireEvent.click(screen.getByRole('button', { name: 'Edit labels' }))
    const bugCheckbox = await screen.findByLabelText('bug')
    fireEvent.click(bugCheckbox)
    await waitFor(() =>
      expect(mockApi.writeIssue).toHaveBeenCalledWith(
        { url: ROW.url },
        { action: 'set-labels', labels: ['bug'], applied: true },
      ),
    )

    // Toggle an assignee
    fireEvent.click(screen.getByRole('button', { name: 'Edit assignees' }))
    const alexCheckbox = await screen.findByLabelText(/alex/i)
    fireEvent.click(alexCheckbox)
    await waitFor(() =>
      expect(mockApi.writeIssue).toHaveBeenCalledWith(
        { url: ROW.url },
        { action: 'set-assignees', assignees: ['alex'], assigned: true },
      ),
    )

    // Load more comments & add a new comment
    fireEvent.click(screen.getByRole('button', { name: 'Load more comments' }))
    expect(await screen.findByText('Second page comment')).toBeVisible()

    fireEvent.change(screen.getByLabelText('Write a comment'), {
      target: { value: 'Looks good to me!' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Comment' }))
    await waitFor(() =>
      expect(mockApi.writeIssue).toHaveBeenCalledWith(
        { url: ROW.url },
        { action: 'comment', body: 'Looks good to me!' },
      ),
    )
  })

  it('hides write controls when host capabilities disable them', async () => {
    bridge.api = createIssuesMockApi({
      listHostIssues: async () => makePageList([makeHostList([ROW])]),
      readIssue: async () => ({
        section: 'detail',
        outcome: {
          ok: true,
          value: makePageDetail(DETAIL, { capabilities: NO_ISSUE_CAPABILITIES }),
        },
      }),
    })

    await renderIssuesPage(`?issue=${encodeURIComponent(ROW.url)}`)
    expect(await screen.findByRole('heading', { name: /Improve issue filter UX/ })).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Edit title' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Close issue' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Edit labels' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Edit assignees' })).toBeNull()
    expect(screen.queryByLabelText('Write a comment')).toBeNull()
  })
})
