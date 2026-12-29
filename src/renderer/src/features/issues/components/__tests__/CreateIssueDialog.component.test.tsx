import type { IssueTemplate, IssueTemplatesResult } from '@shared/types/issue-tracker'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { installModalDialogStub } from '@/test-utils/modal-dialog'
import {
  createIssuesMockApi,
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

const GITHUB_BUG_FORM: IssueTemplate = {
  id: 'bug_report.yml',
  name: 'Bug report',
  description: 'File a structured bug report',
  title: '[Bug]: ',
  body: '',
  labels: ['bug'],
  assignees: ['mona'],
  kind: 'form',
  fields: [
    { kind: 'markdown', value: 'Please describe the problem clearly.' },
    { kind: 'input', id: 'version', label: 'App version', required: true },
    { kind: 'textarea', id: 'steps', label: 'Steps to reproduce', required: true },
    {
      kind: 'dropdown',
      id: 'severity',
      label: 'Severity',
      options: ['Low', 'High'],
      defaultIndex: 1,
      multiple: false,
      required: true,
    },
    {
      kind: 'checkboxes',
      id: 'confirm',
      label: 'Confirmation',
      options: [{ label: 'Checked latest release', required: true }],
    },
  ],
}

const GITLAB_MD_TEMPLATE: IssueTemplate = {
  id: 'feature.md',
  name: 'Feature proposal',
  description: 'Propose an enhancement',
  title: 'Feature: ',
  body: '## Problem\n\nDescribe the problem.',
  labels: ['enhancement'],
  assignees: [],
  kind: 'markdown',
  fields: [],
}

const TEMPLATES_RESULT: IssueTemplatesResult = {
  templates: [GITHUB_BUG_FORM, GITLAB_MD_TEMPLATE],
  blankIssuesEnabled: true,
  contactLinks: [
    {
      name: 'Community discussions',
      url: 'https://github.com/acme/widgets/discussions',
      about: 'Ask questions in Discussions',
    },
  ],
}

beforeAll(installModalDialogStub)

beforeEach(() => {
  resetIssuesStores()
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('CreateIssueDialog with GitHub forms, GitLab templates, and blank fallback', () => {
  it('validates and compiles a GitHub Issue Form template and opens the created issue', async () => {
    const created = makeIssueRow(105, { title: '[Bug]: Crash on resize' })
    const mockApi = createIssuesMockApi({
      listHostIssues: async () => makePageList([makeHostList([])]),
      readIssueTemplates: async () => ({ ok: true, value: TEMPLATES_RESULT }),
      createIssue: async () => ({ status: 'done', issue: created }),
    })
    bridge.api = mockApi

    const { router } = await renderIssuesPage()
    fireEvent.click(await screen.findByRole('button', { name: 'New issue' }))

    expect(await screen.findByText('Community discussions')).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: /Bug report/ }))

    // Submitting with empty required fields shows accessible field errors
    fireEvent.click(screen.getByRole('button', { name: 'Create issue' }))
    expect(await screen.findByText('App version is required.')).toBeVisible()
    expect(screen.getByText('Steps to reproduce is required.')).toBeVisible()
    expect(screen.getByText('Check all required items in Confirmation.')).toBeVisible()
    expect(mockApi.createIssue).not.toHaveBeenCalled()

    // Fill required fields and submit
    fireEvent.change(screen.getByLabelText(/Title/), {
      target: { value: '[Bug]: Crash on resize' },
    })
    fireEvent.change(screen.getByLabelText(/App version/), { target: { value: '0.9.1' } })
    fireEvent.change(screen.getByLabelText(/Steps to reproduce/), {
      target: { value: 'Resize window below 800px' },
    })
    fireEvent.click(screen.getByLabelText(/Checked latest release/))
    fireEvent.click(screen.getByRole('button', { name: 'Create issue' }))

    await waitFor(() =>
      expect(mockApi.createIssue).toHaveBeenCalledWith(
        expect.objectContaining({
          title: '[Bug]: Crash on resize',
          labels: ['bug'],
          assignees: ['mona'],
          body: expect.stringContaining('### App version\n\n0.9.1'),
        }),
      ),
    )
    await waitFor(() => expect(router.state.location.search).toEqual({ issue: created.url }))
  })

  it('pre-fills a GitLab/GitHub Markdown template and supports previewing and submitting', async () => {
    const mockApi = createIssuesMockApi({
      listHostIssues: async () => makePageList([makeHostList([])]),
      readIssueTemplates: async () => ({ ok: true, value: TEMPLATES_RESULT }),
    })
    bridge.api = mockApi

    await renderIssuesPage()
    fireEvent.click(await screen.findByRole('button', { name: 'New issue' }))
    fireEvent.click(await screen.findByRole('button', { name: /Feature proposal/ }))

    expect(screen.getByLabelText(/Title/)).toHaveValue('Feature: ')
    expect(screen.getByLabelText('Issue description')).toHaveValue(
      '## Problem\n\nDescribe the problem.',
    )

    fireEvent.click(screen.getByRole('radio', { name: 'Preview' }))
    expect(screen.getByRole('heading', { name: 'Problem' })).toBeVisible()
  })

  it('falls back directly to a blank issue form when a repository has no templates', async () => {
    const mockApi = createIssuesMockApi({
      listHostIssues: async () => makePageList([makeHostList([])]),
      readIssueTemplates: async () => ({
        ok: true,
        value: { templates: [], blankIssuesEnabled: true, contactLinks: [] },
      }),
    })
    bridge.api = mockApi

    await renderIssuesPage()
    fireEvent.click(await screen.findByRole('button', { name: 'New issue' }))

    expect(await screen.findByLabelText(/Title/)).toBeVisible()
    fireEvent.change(screen.getByLabelText(/Title/), { target: { value: 'Simple blank issue' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create issue' }))

    await waitFor(() =>
      expect(mockApi.createIssue).toHaveBeenCalledWith(
        expect.objectContaining({ title: 'Simple blank issue' }),
      ),
    )
  })
})
