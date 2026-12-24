import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import type { ChangeRequestOpener } from '../ChangeRequestLinkRow'
import { LinkedChangeRequestsSection } from '../LinkedChangeRequestsSection'
import {
  link,
  MERGED_LINK,
  OPEN_URL,
  PLAIN_LINK,
  PLAIN_URL,
  SESSION,
} from './linked-change-request.fixtures'

const mocks = vi.hoisted(() => ({
  listLinkedChangeRequests: vi.fn(),
  linkChangeRequest: vi.fn(),
  unlinkChangeRequest: vi.fn(),
  startChangeRequestWatch: vi.fn(),
  stopChangeRequestWatch: vi.fn(),
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi(mocks),
}))

function opener() {
  return {
    destination: 'inspector',
    openInInspector: vi.fn<(url: string) => void>(),
    openOnWebsite: vi.fn<(url: string) => void>(),
  } satisfies ChangeRequestOpener
}

function renderSection(open = opener(), branchRequestUrl: string | null = OPEN_URL) {
  renderWithQueryClient(
    <LinkedChangeRequestsSection
      sessionId={SESSION}
      branchRequestUrl={branchRequestUrl}
      remote={{ id: 'github', host: 'github.com' }}
      expanded
      onExpandedChange={vi.fn()}
      opener={open}
    />,
  )
  return open
}

describe('The Session Summary pull requests', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.listLinkedChangeRequests.mockResolvedValue([link(), MERGED_LINK, PLAIN_LINK])
  })

  it('lists each linked request with its checks, review and comments, and opens it', async () => {
    const user = userEvent.setup()
    const open = renderSection()

    const row = await screen.findByRole('button', {
      name: 'Fix flaky worktree removal test, #52, Open, 2 checks failed: Integration, Node, 5 checks passed, Review required, 1 unresolved comment',
    })
    expect(screen.getByRole('button', { name: 'Pull requests 3' })).toBeInTheDocument()
    await user.click(row)
    expect(open.openInInspector).toHaveBeenCalledWith(OPEN_URL)

    // A merged request has nothing to watch; a plain link opens on its own site.
    expect(screen.queryByRole('button', { name: 'Watch #51 until checks finish' })).toBeNull()
    expect(screen.getByText('Opens on git.example.org')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /^git\.example\.org.*, Link$/u }))
    expect(open.openOnWebsite).toHaveBeenCalledWith(PLAIN_URL)
    expect(open.openInInspector).toHaveBeenCalledOnce()
  })

  it("starts a watch from the eye and shows the Host's refusal beside it", async () => {
    const user = userEvent.setup()
    const refusal = 'This request already merged, so there is nothing to watch.'
    mocks.startChangeRequestWatch.mockResolvedValue({
      status: 'refused',
      reason: 'finished',
      message: refusal,
    })
    renderSection()

    await user.click(await screen.findByRole('button', { name: 'Watch #52 until checks finish' }))
    expect(mocks.startChangeRequestWatch).toHaveBeenCalledWith(SESSION, { url: OPEN_URL }, 'checks')
    // Shown beside the eye, and announced.
    expect(await screen.findAllByText(refusal)).toHaveLength(2)
    await userEvent.setup().click(screen.getByRole('button', { name: 'Dismiss' }))
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Watch #52 until checks finish' })).toHaveFocus(),
    )
  })

  it('stops a running watch from the same eye', async () => {
    const user = userEvent.setup()
    mocks.listLinkedChangeRequests.mockResolvedValue([
      link({ watch: { until: 'checks', startedBy: 'person', startedAt: 1, checksRunning: true } }),
    ])
    mocks.stopChangeRequestWatch.mockResolvedValue({ status: 'stopped' })
    renderSection()

    await user.click(await screen.findByRole('button', { name: 'Stop watching #52' }))
    expect(mocks.stopChangeRequestWatch).toHaveBeenCalledWith(SESSION, { url: OPEN_URL })
  })

  it('links a pasted address from the keyboard and says why the Host refused it', async () => {
    const user = userEvent.setup()
    mocks.linkChangeRequest.mockResolvedValue({
      status: 'refused',
      reason: 'invalid-url',
      message: 'That is not the address of a change request.',
    })
    renderSection()
    const add = await screen.findByRole('button', { name: 'Link a pull request' })

    add.focus()
    await user.keyboard('{Enter}')
    const field = await screen.findByRole('textbox', { name: 'Pull request address' })
    await waitFor(() => expect(field).toHaveFocus())
    await user.keyboard('not a link{Enter}')
    expect(mocks.linkChangeRequest).toHaveBeenCalledWith(SESSION, { url: 'not a link' })
    expect(
      await screen.findByText('That is not the address of a change request.'),
    ).toBeInTheDocument()
    expect(field).toHaveAttribute('aria-invalid', 'true')

    await user.keyboard('{Escape}')
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Link a pull request' })).toHaveFocus(),
    )
    expect(screen.queryByRole('textbox')).toBeNull()
  })

  it('unlinks a request from its menu without asking first', async () => {
    const user = userEvent.setup()
    mocks.unlinkChangeRequest.mockResolvedValue({ status: 'unlinked' })
    renderSection()

    const actions = await screen.findByRole('button', { name: '#52 actions' })
    // A compact row shows it on hover or focus, and at rest on a touch screen, which has no hover.
    expect(actions).toHaveClass('opacity-0', 'pointer-coarse:opacity-100')
    await user.click(actions)
    const menu = screen.getByRole('menu', { name: '#52 actions' })
    mocks.listLinkedChangeRequests.mockResolvedValue([MERGED_LINK, PLAIN_LINK])
    within(menu).getByRole('menuitem', { name: 'Unlink from session' }).focus()
    await user.keyboard('{Enter}')
    expect(mocks.unlinkChangeRequest).toHaveBeenCalledWith(SESSION, { url: OPEN_URL })
    // The row leaves and focus moves to the first row left, not to the page.
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /^Sidebar fold amendments/u })).toHaveFocus(),
    )
  })

  it("keeps the branch request's row when the Host cannot list links", async () => {
    mocks.listLinkedChangeRequests.mockRejectedValue(new Error('This Host has no linked requests.'))
    const open = renderSection()

    expect(await screen.findByRole('alert')).toHaveTextContent('This Host has no linked requests.')
    await userEvent.setup().click(screen.getByRole('button', { name: 'View PR' }))
    expect(open.openInInspector).toHaveBeenCalledWith(OPEN_URL)
  })
})
