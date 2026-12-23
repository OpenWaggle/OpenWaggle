import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import { LinkedItemsPanel } from '../LinkedItemsPanel'
import { link, MERGED_LINK, OPEN_URL, SESSION } from './linked-change-request.fixtures'

const mocks = vi.hoisted(() => ({
  listLinkedChangeRequests: vi.fn(),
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

  it('waits for the first message in a new chat, reading nothing', () => {
    renderWithQueryClient(<LinkedItemsPanel session={null} openInInspector={vi.fn(() => true)} />)

    expect(screen.getByText('Available after the first message')).toBeInTheDocument()
    expect(mocks.listLinkedChangeRequests).not.toHaveBeenCalled()
  })

  it('says how a request gets linked when nothing is', async () => {
    mocks.listLinkedChangeRequests.mockResolvedValue([])
    renderPanel()

    expect(await screen.findByText(/^Nothing is linked yet\./u)).toBeInTheDocument()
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
