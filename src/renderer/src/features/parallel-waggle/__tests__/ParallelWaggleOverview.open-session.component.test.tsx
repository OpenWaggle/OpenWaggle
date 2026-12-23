import { ParallelWaggleMemberId } from '@shared/types/brand'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useChatStore } from '@/features/chat/state'
import {
  attempt,
  createGroup,
  fusion,
  GEMINI,
  GPT,
  OPUS,
} from './parallel-waggle-groups.test-support'
import { apiMocks } from './parallel-waggle-overview.api-mocks'
import { renderOverview, resetOverviewEnvironment } from './parallel-waggle-overview.test-support'

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi(
    (await import('./parallel-waggle-overview.api-mocks')).apiMocks,
  ),
}))

beforeEach(resetOverviewEnvironment)

describe('the header of the Overview', () => {
  it('heads the page with the group title, then its meta, without repeating it', async () => {
    await renderOverview(createGroup())

    const heading = screen.getByRole('heading', { name: 'Retry failed uploads' })
    expect(heading).toBeInTheDocument()
    expect(screen.getAllByText('Retry failed uploads')).toHaveLength(1)
    expect(heading.nextElementSibling).toHaveTextContent('3 attemptsSeparate worktrees3 finished')
  })

  it('shows the prompt under the title only when it says more than the title', async () => {
    const { unmount } = await renderOverview(createGroup())
    expect(screen.getByText('Retry failed uploads with backoff.')).toBeInTheDocument()
    unmount()

    // A short prompt is the group's title, so a caption would repeat it.
    await renderOverview(
      createGroup({ title: 'Retry failed uploads', promptExcerpt: 'Retry  failed uploads ' }),
    )
    expect(screen.getAllByText(/Retry\s+failed uploads/)).toHaveLength(1)
  })

  it('words one Attempt as "1 attempt"', async () => {
    await renderOverview(createGroup({ members: [attempt('a1', OPUS, 0)] }))

    expect(screen.getByText('1 attempt')).toBeInTheDocument()
  })
})

describe('opening a Session from the Overview while a new-session draft is open', () => {
  // The chat route sends a Session URL back to `/` while the store still holds a draft, so the
  // Session is selected first, which leaves the draft, as the sidebar does.
  beforeEach(() => {
    useChatStore.setState({
      ...useChatStore.getInitialState(),
      draftSession: { projectPath: '/tmp/openwaggle-project' },
    })
  })

  it('selects the new Fusion Session and leaves the draft', async () => {
    apiMocks.startParallelWaggleFusion.mockResolvedValue({
      status: 'applied',
      group: createGroup({
        members: [fusion('f1', GEMINI), attempt('a1', OPUS, 0), attempt('a2', GPT, 1)],
      }),
      createdMemberIds: [ParallelWaggleMemberId('f1')],
    })
    const view = await renderOverview(createGroup())
    fireEvent.click(screen.getByRole('button', { name: 'Fuse results' }))
    fireEvent.click(screen.getByRole('button', { name: 'Start fusion' }))

    await waitFor(() => expect(view.router.state.location.pathname).toBe('/sessions/session-f1'))
    expect(useChatStore.getState().activeSessionId).toBe('session-f1')
    expect(useChatStore.getState().draftSession).toBeNull()
  })

  it('selects the kept Session and leaves the draft', async () => {
    apiMocks.keepParallelWaggleMember.mockResolvedValue({
      status: 'applied',
      keptSessionId: 'session-a2',
      worktrees: { removed: 0, kept: 2, keptReasons: [] },
    })
    const view = await renderOverview(createGroup(), 'a2')

    fireEvent.click(
      within(screen.getByRole('region', { name: 'Keep confirmation' })).getByRole('button', {
        name: 'Keep',
      }),
    )

    await waitFor(() => expect(view.router.state.location.pathname).toBe('/sessions/session-a2'))
    expect(useChatStore.getState().activeSessionId).toBe('session-a2')
    expect(useChatStore.getState().draftSession).toBeNull()
  })
})
