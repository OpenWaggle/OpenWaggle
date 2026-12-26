import { NO_CHANGE_REQUEST_CAPABILITIES } from '@shared/types/change-request-driver'
import { QueryClientProvider } from '@tanstack/react-query'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createRendererQueryClient } from '@/queries/query-client'
import { renderInMemoryRouter } from '@/test-utils/memory-router'
import { FOLDS_ON_NARROW } from '../../model/header-fold'
import { ChangeRequestDetail } from '../ChangeRequestDetail'
import { answerSection, answerSectionWith, PAGE_DETAIL, REQUEST_URL } from './detail-fixtures'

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
    expect(within(header).getByText('Not a project')).toHaveAttribute(
      'title',
      'This repository is not one of your projects. You can read and review the request. To work on it, add a clone of the repository as a project.',
    )
    expect(within(header).getByText('source-control')).toBeInTheDocument()
    expect(await within(header).findByTitle('arivera approved')).toBeInTheDocument()
    expect(within(header).getByTitle('diego has not reviewed yet')).toBeInTheDocument()
    const blocker = await within(header).findByText(/Typecheck & Lint/u)
    // Two lines on a narrow header, the whole sentence in its title.
    expect(blocker).toHaveClass('@max-xl/header:line-clamp-2')
    expect(blocker).toHaveAttribute('title', blocker.textContent)
  })

  // Checked against `kind={verdict.kinds.get(blocker) ?? 'blocks'}` in DetailFacts.tsx.
  it('marks a draft quietly and a failed required check as blocking, each glyph named', async () => {
    mocks.readChangeRequest.mockImplementation(
      answerSectionWith({ ...PAGE_DETAIL, detail: { ...PAGE_DETAIL.detail, state: 'draft' } }),
    )
    await renderDetail()
    const header = screen.getByRole('banner')
    const glyphOf = async (sentence: RegExp) =>
      within((await within(header).findByText(sentence)).closest('li') ?? header).getByRole('img')

    const draft = await glyphOf(/is a draft/u)
    expect(draft).toHaveAccessibleName('Draft')
    expect(draft).not.toHaveClass('text-error')
    expect(await glyphOf(/Typecheck & Lint/u)).toHaveAccessibleName('Blocks the merge')
  })

  // Checked against `aria-describedby={reason === null ? undefined : reasonId}` in DetailMerge.tsx.
  it('says why Merge is off to a screen reader, not only in its title', async () => {
    const reason = 'Required checks must pass before this pull request can merge.'
    mocks.readChangeRequest.mockImplementation(
      answerSectionWith({
        ...PAGE_DETAIL,
        detail: { ...PAGE_DETAIL.detail, merge: { allowed: false, reason, methods: ['squash'] } },
        capabilities: {
          ...NO_CHANGE_REQUEST_CAPABILITIES,
          actions: ['merge'],
          mergeMethods: ['squash'],
        },
      }),
    )
    await renderDetail()
    const merge = await within(screen.getByRole('banner')).findByRole('button', {
      name: 'Squash and merge',
    })

    expect(merge).toHaveAttribute('aria-disabled', 'true')
    expect(merge).toHaveAccessibleDescription(reason)
    // A title alone also makes a description, which screen readers announce unevenly: the
    // reason is an element of the page.
    const described = document.getElementById(merge.getAttribute('aria-describedby') ?? '')
    expect(described).toHaveTextContent(reason)
    expect(described).toHaveClass('sr-only')
  })

  // Checked against `onToggle={() => setDetailsOpen(!detailsOpen)}` in DetailHeader.tsx.
  it('folds the repository, reviewers and labels behind Details on a narrow header', async () => {
    const user = userEvent.setup()
    await renderDetail()
    const header = screen.getByRole('banner')
    const details = within(header).getByRole('button', { name: 'Details' })
    const repository = within(header).getByText('Not a project').closest('p')

    // jsdom draws no container query: the classes say what a narrow header hides.
    expect(details).toHaveAttribute('aria-expanded', 'false')
    expect(header).toHaveAttribute('data-details', 'closed')
    expect(repository).toHaveClass(FOLDS_ON_NARROW)
    expect(within(header).getByText('Reviewers').parentElement).toHaveClass(FOLDS_ON_NARROW)
    expect(within(header).getByText('Merge').parentElement).not.toHaveClass(FOLDS_ON_NARROW)
    // Beside Work on this and Merge, the host's button is its icon alone on a narrow header.
    expect(within(header).getByText('GitHub')).toHaveClass('@max-xl/header:hidden')

    await user.click(details)

    expect(details).toHaveAttribute('aria-expanded', 'true')
    expect(header).toHaveAttribute('data-details', 'open')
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

    await user.click(screen.getByRole('button', { name: 'Back to the list' }))

    expect(onClose).toHaveBeenCalledOnce()
  })
})
