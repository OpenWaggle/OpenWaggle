import { QueryClientProvider } from '@tanstack/react-query'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createRendererQueryClient } from '@/queries/query-client'
import { renderInMemoryRouter } from '@/test-utils/memory-router'
import { ChangeRequestDetail } from '../ChangeRequestDetail'
import { answerSection, PAGE_DETAIL, REQUEST_URL } from './detail-fixtures'

const NUMBER = `#${String(PAGE_DETAIL.detail.number)}`

const mocks = vi.hoisted(() => ({
  readChangeRequest: vi.fn(),
  openExternal: vi.fn(),
  copyToClipboard: vi.fn(),
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    readChangeRequest: mocks.readChangeRequest,
    openExternal: mocks.openExternal,
    copyToClipboard: mocks.copyToClipboard,
  }),
}))

beforeEach(() => {
  vi.clearAllMocks()
  mocks.readChangeRequest.mockImplementation(answerSection)
  mocks.openExternal.mockResolvedValue(undefined)
})

async function renderDetail(path = '/pages/pull-requests') {
  const onClose = vi.fn()
  const view = await renderInMemoryRouter(
    <QueryClientProvider client={createRendererQueryClient()}>
      <ChangeRequestDetail
        url={REQUEST_URL}
        onClose={onClose}
        listHidden={false}
        onToggleList={vi.fn()}
      />
    </QueryClientProvider>,
    path,
  )
  await screen.findByRole('heading', { name: /Host: bound glab api calls/u })
  return { ...view, onClose }
}

describe('ChangeRequestDetail', () => {
  it('heads the request with its state, branches, people and what blocks a merge', async () => {
    await renderDetail()
    const header = screen.getByRole('banner')

    expect(within(header).getByText(NUMBER)).toBeInTheDocument()
    expect(within(header).getByText('Open')).toBeInTheDocument()
    expect(
      await within(header).findByText('mkoval wants to merge 3 commits into'),
    ).toBeInTheDocument()
    expect(within(header).getByText('main')).toHaveAttribute('title', 'main')
    expect(
      within(header).getByRole('button', { name: 'Copy the branch name mk/glab-timeout' }),
    ).toBeInTheDocument()
    expect(within(header).getByText('Not a project')).toBeInTheDocument()
    expect(within(header).getByText('source-control')).toBeInTheDocument()
    expect(await within(header).findByTitle('arivera approved')).toBeInTheDocument()
    expect(within(header).getByTitle('diego has not reviewed yet')).toBeInTheDocument()
    expect(await within(header).findByText(/Typecheck & Lint/u)).toBeInTheDocument()
  })

  it('copies a branch name and opens the request on its host', async () => {
    const user = userEvent.setup()
    await renderDetail()

    await user.click(screen.getByRole('button', { name: 'Copy the branch name mk/glab-timeout' }))
    await user.click(screen.getByRole('button', { name: `Open pull request ${NUMBER} on GitHub` }))

    expect(mocks.copyToClipboard).toHaveBeenCalledWith('mk/glab-timeout')
    await waitFor(() => expect(mocks.openExternal).toHaveBeenCalledWith(REQUEST_URL))
  })

  it('counts each tab and keeps the chosen tab in the route', async () => {
    const user = userEvent.setup()
    const { router } = await renderDetail()

    expect(await screen.findByRole('tab', { name: 'Checks, 1 of 2 checks failed' })).toBeVisible()
    expect(screen.getByRole('tab', { name: 'Commits, 3 commits' })).toBeVisible()
    expect(screen.getByRole('tab', { name: 'Code, 4 changed files' })).toBeVisible()
    await user.click(screen.getByRole('tab', { name: /^Commits/u }))

    expect(router.state.location.search).toMatchObject({ tab: 'commits' })
    expect(await screen.findByText('fix(source-control): bound glab api calls')).toBeVisible()
  })

  it('opens on the tab a link names', async () => {
    await renderDetail('/pages/pull-requests?tab=commits')

    expect(screen.getByRole('tab', { name: /^Commits/u })).toHaveAttribute('aria-selected', 'true')
  })

  it('moves between tabs with the arrow keys, wrapping at the ends', async () => {
    const user = userEvent.setup()
    await renderDetail()
    const conversation = screen.getByRole('tab', { name: /^Conversation/u })

    conversation.focus()
    await user.keyboard('{ArrowLeft}')

    const commits = screen.getByRole('tab', { name: /^Commits/u })
    expect(commits).toHaveFocus()
    expect(commits).toHaveAttribute('aria-selected', 'true')
    await user.keyboard('{Home}')
    expect(conversation).toHaveFocus()
  })

  it('says why the request could not be read and reads it again on Try again', async () => {
    const user = userEvent.setup()
    mocks.readChangeRequest.mockResolvedValueOnce({
      section: 'detail',
      outcome: { ok: false, code: 'not-found', message: 'Not Found' },
    })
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

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'GitHub did not find this pull request, or the account OpenWaggle uses cannot see it.',
    )
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(
      await screen.findByRole('heading', { name: /Host: bound glab api calls/u }),
    ).toBeInTheDocument()
  })

  it('closes from its header', async () => {
    const user = userEvent.setup()
    const { onClose } = await renderDetail()

    await user.click(screen.getByRole('button', { name: `Close pull request ${NUMBER}` }))

    expect(onClose).toHaveBeenCalledOnce()
  })
})
