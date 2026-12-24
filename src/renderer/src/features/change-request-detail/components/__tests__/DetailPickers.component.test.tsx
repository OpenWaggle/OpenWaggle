import type { ChangeRequestViewerPermissions } from '@shared/types/change-request-hosted'
import type { ChangeRequestPageDetail } from '@shared/types/change-request-page'
import type { ChangeRequestWriteResult } from '@shared/types/change-request-write'
import { QueryClientProvider } from '@tanstack/react-query'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createRendererQueryClient } from '@/queries/query-client'
import { renderInMemoryRouter } from '@/test-utils/memory-router'
import { ChangeRequestDetail } from '../ChangeRequestDetail'
import { answerSectionWith, EDITABLE_PAGE_DETAIL, REQUEST_URL } from './detail-fixtures'

const NUMBER = `#${String(EDITABLE_PAGE_DETAIL.detail.number)}`

const mocks = vi.hoisted(() => ({
  readChangeRequest: vi.fn(),
  writeChangeRequest: vi.fn(),
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    readChangeRequest: mocks.readChangeRequest,
    writeChangeRequest: mocks.writeChangeRequest,
  }),
}))

const DONE: ChangeRequestWriteResult = { status: 'done', detail: null }

const ALL_PERMISSIONS: ChangeRequestViewerPermissions = {
  actions: [],
  mergeMethods: [],
  edit: true,
  comment: true,
  resolveThreads: true,
  reviewVerdicts: [],
  requestReviewers: true,
  labels: true,
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.writeChangeRequest.mockResolvedValue(DONE)
})

async function renderDetail(page: ChangeRequestPageDetail = EDITABLE_PAGE_DETAIL) {
  mocks.readChangeRequest.mockImplementation(answerSectionWith(page))
  const user = userEvent.setup()
  await renderInMemoryRouter(
    <QueryClientProvider client={createRendererQueryClient()}>
      <ChangeRequestDetail
        url={REQUEST_URL}
        onClose={vi.fn()}
        listHidden={false}
        onToggleList={vi.fn()}
      />
    </QueryClientProvider>,
  )
  await screen.findByRole('heading', { name: /Host: bound glab api calls/u })
  return user
}

describe('the header pickers', () => {
  it('applies a label found by the filter, busy until the host answers', async () => {
    let answer: (result: ChangeRequestWriteResult) => void = () => {}
    mocks.writeChangeRequest.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    const user = await renderDetail()

    await user.click(screen.getByRole('button', { name: 'Edit labels' }))
    const picker = screen.getByRole('dialog', { name: `Labels of pull request ${NUMBER}` })
    expect(await within(picker).findByRole('checkbox', { name: 'source-control' })).toBeChecked()
    await user.type(within(picker).getByRole('textbox', { name: 'Filter labels' }), 'bu')
    expect(within(picker).queryByRole('checkbox', { name: 'docs' })).not.toBeInTheDocument()
    const bug = within(picker).getByRole('checkbox', { name: 'bug' })
    await user.click(bug)

    expect(mocks.writeChangeRequest).toHaveBeenCalledWith(
      { url: REQUEST_URL },
      { action: 'set-labels', labels: ['bug'], applied: true },
    )
    expect(bug).toHaveAttribute('aria-disabled', 'true')
    answer({ status: 'failed', code: 'unknown', message: 'GitHub did not answer.' })
    expect(await within(picker).findByRole('alert')).toHaveTextContent('GitHub did not answer.')
    expect(bug).toHaveAttribute('aria-disabled', 'false')
  })

  it('asks a team for a review once the search finds it', async () => {
    const user = await renderDetail()

    await user.click(screen.getByRole('button', { name: 'Edit reviewers' }))
    const picker = screen.getByRole('dialog', { name: `Reviewers of pull request ${NUMBER}` })
    expect(await within(picker).findByRole('checkbox', { name: 'diego' })).toBeChecked()
    await user.type(
      within(picker).getByRole('textbox', { name: 'Search people and teams' }),
      'core',
    )
    await waitFor(() =>
      expect(within(picker).queryByRole('checkbox', { name: 'diego' })).not.toBeInTheDocument(),
    )
    await user.click(within(picker).getByRole('checkbox', { name: 'acme/core' }))

    expect(mocks.readChangeRequest).toHaveBeenCalledWith(
      { url: REQUEST_URL },
      { section: 'reviewer-candidates', query: 'core' },
    )
    await waitFor(() =>
      expect(mocks.writeChangeRequest).toHaveBeenCalledWith(
        { url: REQUEST_URL },
        { action: 'set-reviewers', reviewers: [{ id: 't-1', kind: 'team' }], requested: true },
      ),
    )
  })

  const base = EDITABLE_PAGE_DETAIL
  it.each([
    {
      control: 'Edit title and description',
      page: { ...base, capabilities: { ...base.capabilities, edit: false } },
    },
    {
      control: 'Edit title and description',
      page: { ...base, permissions: { ...ALL_PERMISSIONS, edit: false } },
    },
    {
      control: 'Edit labels',
      page: { ...base, capabilities: { ...base.capabilities, labels: false } },
    },
    {
      control: 'Edit labels',
      page: { ...base, permissions: { ...ALL_PERMISSIONS, labels: false } },
    },
    {
      control: 'Edit reviewers',
      page: { ...base, capabilities: { ...base.capabilities, reviewers: false } },
    },
    {
      control: 'Edit reviewers',
      page: { ...base, permissions: { ...ALL_PERMISSIONS, requestReviewers: false } },
    },
    {
      control: 'Edit reviewers',
      page: { ...base, detail: { ...base.detail, state: 'merged' as const } },
    },
  ])('hides $control where the host or the person cannot use it', async ({ control, page }) => {
    await renderDetail(page)

    expect(screen.queryByRole('button', { name: control })).not.toBeInTheDocument()
    // The other two stay: only the missing capability or permission hides a control.
    expect(screen.getAllByRole('button', { name: /^Edit /u })).toHaveLength(2)
  })
})
