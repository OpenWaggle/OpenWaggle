import type { IssueSectionRead } from '@shared/types/issue-page'
import type { IssueTemplatesResult } from '@shared/types/issue-tracker'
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
const openLinkMock = vi.hoisted(() => vi.fn(async () => undefined))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApiOf(bridge),
}))

vi.mock('@/shell/open-workspace-web-link', () => ({
  openWorkspaceWebLink: openLinkMock,
}))

const ISSUE_1 = makeIssueRow(10, { title: 'First page issue' })
const ISSUE_2 = makeIssueRow(11, { title: 'Second page issue' })
const ISSUE_GL = makeIssueRow(20, {
  tracker: 'gitlab',
  host: 'gitlab.example.test',
  repository: 'acme/widgets',
  title: 'GitLab issue',
})

beforeEach(() => {
  resetIssuesStores()
  openLinkMock.mockReset()
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('IssuesPage review regressions (links, pagination, host filter, images, reactions, forms)', () => {
  it('opens external links with empty ownerKey and filters unsafe contact links', async () => {
    const templates: IssueTemplatesResult = {
      templates: [],
      blankIssuesEnabled: true,
      contactLinks: [
        { name: 'Safe docs', url: 'https://github.com/acme/widgets/discussions', about: 'Valid' },
        { name: 'Insecure http', url: 'http://example.test/help', about: 'Rejected' },
        { name: 'Script link', url: 'javascript:alert(1)', about: 'Rejected' },
        { name: 'Cred link', url: 'https://u:p@github.com/acme/widgets', about: 'Rejected' },
      ],
    }
    bridge.api = createIssuesMockApi({
      listHostIssues: async () => makePageList([makeHostList([ISSUE_1])]),
      readIssue: async (_target, section) => {
        if (section === 'detail') {
          return {
            section: 'detail',
            outcome: { ok: true, value: makePageDetail(makeIssueDetail(10)) },
          }
        }
        return {
          section: 'comments',
          outcome: { ok: true, value: { items: [], nextCursor: null, totalCount: 0 } },
        }
      },
      readIssueTemplates: async () => ({ ok: true, value: templates }),
    })

    await renderIssuesPage(`?issue=${encodeURIComponent(ISSUE_1.url)}`)
    fireEvent.click(await screen.findByRole('button', { name: 'Open on GitHub' }))
    await waitFor(() => expect(openLinkMock).toHaveBeenCalledWith('', ISSUE_1.url))

    fireEvent.click(screen.getByRole('button', { name: 'New issue' }))
    expect(await screen.findByText('Safe docs')).toBeVisible()
    expect(screen.queryByText('Insecure http')).toBeNull()
    expect(screen.queryByText('Script link')).toBeNull()
    expect(screen.queryByText('Cred link')).toBeNull()

    fireEvent.click(screen.getByText('Safe docs'))
    await waitFor(() =>
      expect(openLinkMock).toHaveBeenCalledWith('', 'https://github.com/acme/widgets/discussions'),
    )
  })

  it('retries page 2 directly on failure and keeps roving tabIndex on focused page 2 rows', async () => {
    let page2Attempts = 0
    const mockApi = createIssuesMockApi({
      listHostIssues: async (query) => {
        if (query.page?.cursor === 'p2') {
          page2Attempts += 1
          if (page2Attempts === 1) throw new Error('Transient page 2 error')
          return makePageList([makeHostList([ISSUE_2])])
        }
        return makePageList([makeHostList([ISSUE_1], { nextCursor: 'p2' })])
      },
    })
    bridge.api = mockApi

    await renderIssuesPage()
    await screen.findByRole('button', { name: /First page issue/ })

    fireEvent.click(screen.getByRole('button', { name: 'Show more' }))
    const retryBtn = await screen.findByRole('button', { name: 'Retry' })
    const callsBeforeRetry = mockApi.listHostIssues.mock.calls.length

    fireEvent.click(retryBtn)
    const page2Row = await screen.findByRole('button', { name: /Second page issue/ })
    expect(mockApi.listHostIssues.mock.calls.length).toBeGreaterThan(callsBeforeRetry)
    const lastCall = mockApi.listHostIssues.mock.calls.at(-1)?.[0]
    expect(lastCall?.page?.cursor).toBe('p2')

    act(() => page2Row.focus())
    await waitFor(() => expect(page2Row).toHaveAttribute('tabindex', '0'))
  })

  it('retains all hosts in HostFilterMenu when one host is selected and allows clearing', async () => {
    bridge.api = createIssuesMockApi({
      listHostIssues: async (query) => {
        if (query.host === 'gitlab.example.test') {
          return makePageList(
            [makeHostList([], { tracker: 'gitlab', host: 'gitlab.example.test' })],
            [],
          )
        }
        return makePageList([
          makeHostList([ISSUE_1]),
          makeHostList([ISSUE_GL], { tracker: 'gitlab', host: 'gitlab.example.test' }),
        ])
      },
    })

    await renderIssuesPage()
    await screen.findByRole('button', { name: /GitLab issue/ })

    fireEvent.click(screen.getByRole('button', { name: 'All hosts' }))
    expect(screen.getByRole('menu', { name: 'Hosts' })).toHaveAttribute('popover', 'manual')
    fireEvent.click(await screen.findByRole('menuitemradio', { name: 'gitlab.example.test' }))

    const hostTrigger = await screen.findByRole('button', { name: 'gitlab.example.test' })
    expect(hostTrigger).toBeEnabled()
    expect(hostTrigger).toHaveAttribute('title', 'gitlab.example.test')

    fireEvent.click(hostTrigger)
    expect(await screen.findByRole('menuitemradio', { name: 'github.com' })).toBeVisible()
    expect(screen.getByRole('menuitemradio', { name: 'All hosts' })).toBeVisible()
  })

  it('proxies detail Markdown images via Host section and normalizes reaction aliases', async () => {
    const detailWithImage = makeIssueDetail(10, {
      body: 'Screenshot:\n\n![Diagram](https://github.com/acme/widgets/assets/diag.png)',
      reactions: [{ content: '+1', count: 2, viewerHasReacted: true }],
    })
    const mockApi = createIssuesMockApi({
      listHostIssues: async () => makePageList([makeHostList([ISSUE_1])]),
      readIssue: async (_target, section) => {
        if (section === 'detail') {
          const read: IssueSectionRead = {
            section: 'detail',
            outcome: { ok: true, value: makePageDetail(detailWithImage) },
          }
          return read
        }
        if (typeof section === 'object' && section.section === 'image') {
          const read: IssueSectionRead = {
            section: 'image',
            outcome: {
              ok: true,
              value: {
                status: 'image',
                dataUrl: 'data:image/png;base64,AAAA',
                mimeType: 'image/png',
                bytes: 3,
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

    await renderIssuesPage(`?issue=${encodeURIComponent(ISSUE_1.url)}`)
    const img = await screen.findByRole('img', { name: 'Diagram' })
    expect(img).toHaveAttribute('src', 'data:image/png;base64,AAAA')

    // Reaction picker should recognize '+1' alias as already reacted 'thumbs-up'
    fireEvent.click(screen.getByRole('button', { name: 'Add a reaction' }))
    const thumbsItem = await screen.findByRole('menuitemcheckbox', { name: 'Thumbs up' })
    expect(thumbsItem).toHaveAttribute('aria-checked', 'true')
    fireEvent.click(thumbsItem)
    await waitFor(() =>
      expect(mockApi.writeIssue).toHaveBeenCalledWith(
        { url: ISSUE_1.url },
        { action: 'react', content: 'thumbs-up', reacted: false },
      ),
    )
  })

  it('switches YAML form from Preview back to Write on field errors and strips @ from assignees', async () => {
    const formTemplate: IssueTemplatesResult = {
      templates: [
        {
          id: 'bug.yml',
          name: 'Bug form',
          description: 'Structured bug report',
          title: '[Bug]: ',
          body: '',
          labels: [],
          assignees: [],
          kind: 'form',
          fields: [{ kind: 'input', id: 'ver', label: 'Version', required: true }],
        },
      ],
      blankIssuesEnabled: true,
      contactLinks: [],
    }
    const mockApi = createIssuesMockApi({
      listHostIssues: async () => makePageList([makeHostList([ISSUE_1])]),
      readIssueTemplates: async () => ({ ok: true, value: formTemplate }),
    })
    bridge.api = mockApi

    await renderIssuesPage()
    fireEvent.click(await screen.findByRole('button', { name: 'New issue' }))
    fireEvent.click(await screen.findByRole('button', { name: /Bug form/ }))

    const dialog = screen.getByRole('dialog', { name: 'New issue' })
    fireEvent.click(within(dialog).getByRole('radio', { name: 'Preview' }))
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create issue' }))

    expect(await within(dialog).findByText('Version is required.')).toBeVisible()
    fireEvent.change(within(dialog).getByLabelText(/Version/), { target: { value: '1.0.0' } })
    fireEvent.change(within(dialog).getByLabelText(/Assignees/), {
      target: { value: '@mona, @@alex' },
    })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create issue' }))

    await waitFor(() =>
      expect(mockApi.createIssue).toHaveBeenCalledWith(
        expect.objectContaining({ assignees: ['mona', 'alex'] }),
      ),
    )
  })
})
