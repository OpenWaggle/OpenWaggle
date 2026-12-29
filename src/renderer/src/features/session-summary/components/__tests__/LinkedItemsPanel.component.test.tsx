import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import { LinkedItemsPanel } from '../LinkedItemsPanel'
import { link, MERGED_LINK, OPEN_URL, SESSION } from './linked-change-request.fixtures'

const GITLAB_URL = 'https://gitlab.com/team/app/-/merge_requests/212'

/** A GitLab merge request, which GitLab numbers `!212`. */
const GITLAB_LINK = link({
  key: 'gitlab:gitlab.com/team/app!212',
  identity: {
    provider: 'gitlab',
    host: 'gitlab.com',
    owner: 'team',
    repository: 'app',
    number: 212,
    url: GITLAB_URL,
  },
})

const SOURCE_URL = 'https://src.corp.example/@team/app/pull/7'

/** A TanStack Source pull request on a self-hosted server. */
const SOURCE_LINK = link({
  key: 'tanstack-source:src.corp.example/@team/app#7',
  identity: {
    provider: 'tanstack-source',
    host: 'src.corp.example',
    owner: 'team',
    repository: 'app',
    number: 7,
    url: SOURCE_URL,
  },
})

const mocks = vi.hoisted(() => ({
  listLinkedChangeRequests: vi.fn(),
  listLinkedIssues: vi.fn(),
  getChangeRequestOpenDestination: vi.fn(),
  openExternal: vi.fn(),
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi(mocks),
}))

function renderPanel(openInInspector = vi.fn<(url: string) => boolean>(() => true)) {
  renderWithQueryClient(
    <LinkedItemsPanel
      session={{ id: SESSION, projectPath: '/repo' }}
      openInInspector={openInInspector}
    />,
  )
  return openInInspector
}

describe('Linked items', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.listLinkedIssues.mockResolvedValue([])
    mocks.getChangeRequestOpenDestination.mockResolvedValue({ destination: 'inspector' })
  })

  it('lists every linked request in full rows and opens one in the inspector', async () => {
    const user = userEvent.setup()
    mocks.listLinkedChangeRequests.mockResolvedValue([link(), MERGED_LINK])
    const openInInspector = renderPanel()

    const list = await screen.findByRole('list')
    expect(within(list).getAllByRole('listitem')).toHaveLength(2)
    // A roomy row names its source and its failed checks without a hover.
    expect(within(list).getByText('Branch of this session')).toBeInTheDocument()
    expect(within(list).getByText('Integration')).toBeInTheDocument()

    await user.click(within(list).getByRole('button', { name: /^Fix flaky worktree/u }))
    expect(openInInspector).toHaveBeenCalledWith(OPEN_URL)
    expect(mocks.openExternal).not.toHaveBeenCalled()
  })

  // QA: a request the Host never read showed "o/r #999999" on both lines.
  it('names a request it has not read once, by its repository and number', async () => {
    mocks.listLinkedChangeRequests.mockResolvedValue([link({ snapshot: null })])
    renderPanel()

    const list = await screen.findByRole('list')
    expect(within(list).getAllByText(/#52/u)).toHaveLength(1)
    expect(within(list).getByText('o/r #52')).toBeInTheDocument()
    expect(within(list).getByText('Not read yet')).toBeInTheDocument()
  })

  it('waits for the first message in a new chat, reading nothing', () => {
    renderWithQueryClient(<LinkedItemsPanel session={null} openInInspector={vi.fn(() => true)} />)

    expect(screen.getByText('Available after the first message')).toBeInTheDocument()
    expect(mocks.listLinkedChangeRequests).not.toHaveBeenCalled()
  })

  it('says how a request gets linked when nothing is', async () => {
    mocks.listLinkedChangeRequests.mockResolvedValue([])
    renderPanel()

    // The panel does not know the project's provider, so its words fit GitHub and GitLab.
    expect(await screen.findByText(/^Nothing is linked yet\./u)).toHaveTextContent(
      'The pull or merge request of this session',
    )
    expect(screen.getByRole('region', { name: 'Pull and merge requests' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Link a pull or merge request' })).toBeInTheDocument()
  })

  it('writes a GitLab merge request as GitLab does, with its menu shown at rest', async () => {
    mocks.listLinkedChangeRequests.mockResolvedValue([GITLAB_LINK])
    renderPanel()

    const list = await screen.findByRole('list')
    expect(screen.getByRole('region', { name: 'Merge requests' })).toBeInTheDocument()
    expect(within(list).getByText('team/app !212')).toBeInTheDocument()
    expect(
      within(list).getByRole('button', { name: 'Watch !212 until checks finish' }),
    ).toBeVisible()
    // Roomy rows show their menu without a hover, so touch reaches Copy link and Unlink.
    expect(within(list).getByRole('button', { name: '!212 actions' })).not.toHaveClass('opacity-0')
    expect(screen.getByRole('button', { name: 'Link a merge request' })).toBeInTheDocument()
  })

  // Failed against LinkedChangeRequestRow.tsx, whose "Open on GitLab" disagreed with the sidebar
  // glyph's "Link to git.acme.com" for the same request.
  it('names a self-hosted GitLab merge request by its host, as the sidebar does', async () => {
    const user = userEvent.setup()
    const url = 'https://git.acme.com/team/app/-/merge_requests/3'
    mocks.listLinkedChangeRequests.mockResolvedValue([
      link({
        key: 'gitlab:git.acme.com/team/app!3',
        identity: { ...GITLAB_LINK.identity, host: 'git.acme.com', number: 3, url },
      }),
    ])
    renderPanel()

    await user.click(await screen.findByRole('button', { name: '!3 actions' }))
    expect(screen.getByRole('menuitem', { name: 'Open on git.acme.com' })).toBeInTheDocument()
  })

  it('uses words for both providers when the list mixes them', async () => {
    mocks.listLinkedChangeRequests.mockResolvedValue([link(), GITLAB_LINK])
    renderPanel()

    expect(await screen.findByRole('button', { name: '#52 actions' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '!212 actions' })).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Pull and merge requests' })).toBeInTheDocument()
  })

  // Fails against `providers.size !== 1` in LinkedItemsPanel.tsx's terminologyOf. A linked
  // request's provider was read off its address, so a self-hosted server is named by its host,
  // as the sidebar glyph names it, and the `/pull/7` address never reads as GitHub's.
  it('says "pull requests" for GitHub and TanStack Source together, and names each site', async () => {
    const user = userEvent.setup()
    mocks.listLinkedChangeRequests.mockResolvedValue([link(), SOURCE_LINK])
    renderPanel()

    await user.click(await screen.findByRole('button', { name: '#7 actions' }))
    expect(screen.getByRole('menuitem', { name: 'Open on src.corp.example' })).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Pull requests' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Link a pull request' })).toBeInTheDocument()
  })

  it('shows why the list failed and reads it again on request', async () => {
    const user = userEvent.setup()
    mocks.listLinkedChangeRequests
      .mockRejectedValueOnce(new Error('The Session Host is not running.'))
      .mockResolvedValueOnce([link()])
    renderPanel()

    expect(await screen.findByRole('alert')).toHaveTextContent('The Session Host is not running.')
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('list')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).toBeNull()
  })
})
