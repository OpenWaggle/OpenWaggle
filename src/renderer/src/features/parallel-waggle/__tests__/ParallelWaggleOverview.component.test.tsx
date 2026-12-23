import { ParallelWaggleMemberId } from '@shared/types/brand'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useUIStore } from '@/shell/ui-store'
import {
  attempt,
  createGroup,
  fusion,
  GEMINI,
  GPT,
  GROUP_ID,
  OPUS,
} from './parallel-waggle-groups.test-support'
import { apiMocks } from './parallel-waggle-overview.api-mocks'
import { renderOverview, resetOverviewEnvironment } from './parallel-waggle-overview.test-support'

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi(
    (await import('./parallel-waggle-overview.api-mocks')).apiMocks,
  ),
}))

const card = (name: string) => {
  const found = screen
    .getAllByRole('article')
    .find((candidate) => within(candidate).queryByText(name) !== null)
  if (found === undefined) throw new Error(`No card for ${name}.`)
  return found
}

const attemptCards = () => [
  ...document.querySelectorAll<HTMLElement>('[data-qa="parallel-waggle-attempt-card"]'),
]

beforeEach(() => {
  resetOverviewEnvironment()
  useUIStore.getState().clearToast()
})

describe('the Overview of a Parallel Waggle group', () => {
  it('shows the meta and a card per Attempt with its reply, changes, time and cost', async () => {
    await renderOverview(createGroup())

    expect(screen.getByText('3 attempts')).toBeInTheDocument()
    expect(screen.getByText('Separate worktrees')).toBeInTheDocument()
    expect(screen.getByText('3 finished')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add model' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Archive' })).toBeInTheDocument()

    expect(attemptCards()).toHaveLength(3)
    const opus = card('Opus 4')
    expect(opus).toHaveTextContent('Reply of a1.')
    expect(opus).toHaveTextContent('+12 -3 · 2 files')
    expect(opus).toHaveTextContent('4m 12s')
    expect(opus).toHaveTextContent('$0.19')
    for (const action of ['Open', 'Keep', 'Diff']) {
      expect(within(opus).getByRole('button', { name: action })).toBeInTheDocument()
    }
    expect(
      within(opus).getByRole('button', { name: 'Detach Opus 4 as a standalone session' }),
    ).toBeInTheDocument()
    expect(within(opus).getByRole('button', { name: 'Archive Opus 4' })).toBeInTheDocument()
  })

  it('has no Fused result card before a Fusion, and one with Open & continue after', async () => {
    const { unmount } = await renderOverview(createGroup())
    expect(screen.queryByRole('region', { name: 'Fused result' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Fuse results' })).toBeInTheDocument()
    unmount()

    const fused = createGroup({
      members: [fusion('f1', GPT), attempt('a1', OPUS, 0), attempt('a2', GPT, 1)],
    })
    await renderOverview(fused)

    const region = screen.getByRole('region', { name: 'Fused result' })
    for (const action of ['Open & continue', 'Keep', 'Diff']) {
      expect(within(region).getByRole('button', { name: action })).toBeInTheDocument()
    }
    expect(screen.getByRole('button', { name: 'Fuse again' })).toBeInTheDocument()
  })

  it('opens an Attempt as an ordinary Session', async () => {
    const view = await renderOverview(createGroup())

    fireEvent.click(within(card('GPT-5')).getByRole('button', { name: 'Open' }))

    await waitFor(() => expect(view.router.state.location.pathname).toBe('/sessions/session-a2'))
  })

  it('detaches and archives an Attempt through the Host', async () => {
    apiMocks.detachParallelWaggleMember.mockResolvedValue({
      status: 'applied',
      group: createGroup(),
      createdMemberIds: [],
    })
    apiMocks.archiveSession.mockResolvedValue(undefined)
    await renderOverview(createGroup())

    fireEvent.click(
      within(card('GPT-5')).getByRole('button', { name: 'Detach GPT-5 as a standalone session' }),
    )
    await waitFor(() =>
      expect(apiMocks.detachParallelWaggleMember).toHaveBeenCalledWith({
        groupId: GROUP_ID,
        memberId: 'a2',
      }),
    )
    fireEvent.click(within(card('Gemini 3')).getByRole('button', { name: 'Archive Gemini 3' }))
    await waitFor(() => expect(apiMocks.archiveSession).toHaveBeenCalledWith('session-a3'))
  })

  it('shows what the Host refuses as an error, "not-implemented" included', async () => {
    apiMocks.detachParallelWaggleMember.mockResolvedValue({
      status: 'refused',
      code: 'not-implemented',
      message: 'Parallel Waggle groups are not available yet.',
    })
    await renderOverview(createGroup())

    fireEvent.click(
      within(card('GPT-5')).getByRole('button', { name: 'Detach GPT-5 as a standalone session' }),
    )

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Parallel Waggle groups are not available yet.',
    )
  })
})

describe('fusing the results of a group', () => {
  it('chooses with every finished Attempt selected, and starts from two', async () => {
    await renderOverview(createGroup())

    fireEvent.click(screen.getByRole('button', { name: 'Fuse results' }))

    const bar = screen.getByRole('region', { name: 'Fuse results' })
    expect(bar).toHaveTextContent('3 of 3 selected')
    expect(bar).toHaveTextContent('Code fusion · fresh worktree')
    // Selection mode leaves the cards with no actions of their own.
    expect(screen.queryByRole('button', { name: 'Keep' })).toBeNull()
    const start = within(bar).getByRole('button', { name: 'Start fusion' })
    expect(start).toBeEnabled()

    fireEvent.click(screen.getByRole('button', { name: 'Include GPT-5 in the fusion' }))
    fireEvent.click(screen.getByRole('button', { name: 'Include Gemini 3 in the fusion' }))
    expect(bar).toHaveTextContent('1 of 3 selected')
    expect(start).toBeDisabled()

    fireEvent.click(screen.getByRole('button', { name: 'Include GPT-5 in the fusion' }))
    expect(bar).toHaveTextContent('2 of 3 selected')
    expect(start).toBeEnabled()

    fireEvent.click(within(bar).getByRole('button', { name: 'Cancel' }))
    expect(screen.getByRole('region', { name: 'Overview actions' })).toBeInTheDocument()
  })

  it('starts the Fusion with the chosen model and opens its Session', async () => {
    const withFusion = createGroup({
      members: [fusion('f1', GEMINI), attempt('a1', OPUS, 0), attempt('a2', GPT, 1)],
    })
    apiMocks.startParallelWaggleFusion.mockResolvedValue({
      status: 'applied',
      group: withFusion,
      createdMemberIds: [ParallelWaggleMemberId('f1')],
    })
    const view = await renderOverview(createGroup())
    fireEvent.click(screen.getByRole('button', { name: 'Fuse results' }))
    fireEvent.click(screen.getByRole('button', { name: 'Include Gemini 3 in the fusion' }))

    const bar = screen.getByRole('region', { name: 'Fuse results' })
    fireEvent.change(within(bar).getByRole('combobox', { name: 'Fuse with' }), {
      target: { value: String(GEMINI) },
    })
    fireEvent.click(within(bar).getByRole('button', { name: 'Start fusion' }))

    await waitFor(() => expect(view.router.state.location.pathname).toBe('/sessions/session-f1'))
    expect(apiMocks.startParallelWaggleFusion).toHaveBeenCalledWith(
      expect.objectContaining({
        groupId: GROUP_ID,
        memberIds: ['a1', 'a2'],
        model: GEMINI,
        thinkingLevel: 'medium',
      }),
    )
  })

  it('words the Fusion as Answers when the Attempts share a folder', async () => {
    await renderOverview(createGroup({ workspace: 'shared-folder' }))

    fireEvent.click(screen.getByRole('button', { name: 'Fuse results' }))

    expect(screen.getByRole('region', { name: 'Fuse results' })).toHaveTextContent('Answers')
  })

  it('leaves an Attempt that has not finished out of the selection', async () => {
    await renderOverview(
      createGroup({
        status: 'running',
        members: [
          attempt('a1', OPUS, 0),
          attempt('a2', GPT, 1),
          attempt('a3', GEMINI, 2, { state: 'running', durationMs: null }),
        ],
      }),
    )

    fireEvent.click(screen.getByRole('button', { name: 'Fuse results' }))

    expect(screen.getByRole('region', { name: 'Fuse results' })).toHaveTextContent(
      '2 of 3 selected',
    )
    expect(screen.getByRole('button', { name: 'Include Gemini 3 in the fusion' })).toBeDisabled()
  })

  it('keeps Fuse results off until two Attempts have finished', async () => {
    await renderOverview(
      createGroup({
        status: 'running',
        members: [
          attempt('a1', OPUS, 0),
          attempt('a2', GPT, 1, { state: 'running', durationMs: null }),
        ],
      }),
    )

    expect(screen.getByRole('button', { name: 'Fuse results' })).toBeDisabled()
  })

  it('shows the Host refusing a Fusion and stays in selection mode', async () => {
    apiMocks.startParallelWaggleFusion.mockResolvedValue({
      status: 'refused',
      code: 'fusion-model-required',
      message: 'Pick a Fusion model.',
    })
    const view = await renderOverview(createGroup())
    fireEvent.click(screen.getByRole('button', { name: 'Fuse results' }))

    fireEvent.click(screen.getByRole('button', { name: 'Start fusion' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('Pick a Fusion model.')
    expect(screen.getByRole('region', { name: 'Fuse results' })).toBeInTheDocument()
    expect(view.router.state.location.pathname).toBe(`/parallel-waggle/${String(GROUP_ID)}`)
  })
})

describe('keeping a member', () => {
  it('opens the confirmation from a card, which the Overview route carries as `keep`', async () => {
    const view = await renderOverview(createGroup())

    fireEvent.click(within(card('GPT-5')).getByRole('button', { name: 'Keep' }))

    await waitFor(() => expect(view.router.state.location.search).toEqual({ keep: 'a2' }))
  })

  it('asks before it archives the others, and keeps the worktrees by default', async () => {
    apiMocks.keepParallelWaggleMember.mockResolvedValue({
      status: 'applied',
      keptSessionId: 'session-a2',
      worktrees: { removed: 0, kept: 2, keptReasons: [] },
    })
    const view = await renderOverview(createGroup(), 'a2')

    const bar = screen.getByRole('region', { name: 'Keep confirmation' })
    expect(bar).toHaveTextContent('Keep GPT-5 and archive the others?')
    const remove = within(bar).getByRole('checkbox', { name: 'Also remove other worktrees' })
    expect(remove).not.toBeChecked()

    fireEvent.click(within(bar).getByRole('button', { name: 'Keep' }))

    await waitFor(() => expect(view.router.state.location.pathname).toBe('/sessions/session-a2'))
    expect(apiMocks.keepParallelWaggleMember).toHaveBeenCalledWith({
      groupId: GROUP_ID,
      memberId: 'a2',
      removeOtherWorktrees: false,
    })
  })

  it('removes the other worktrees only once the person ticks the box', async () => {
    apiMocks.keepParallelWaggleMember.mockResolvedValue({
      status: 'applied',
      keptSessionId: 'session-a1',
      worktrees: { removed: 2, kept: 0, keptReasons: [] },
    })
    await renderOverview(createGroup(), 'a1')

    const bar = screen.getByRole('region', { name: 'Keep confirmation' })
    fireEvent.click(within(bar).getByRole('checkbox', { name: 'Also remove other worktrees' }))
    fireEvent.click(within(bar).getByRole('button', { name: 'Keep' }))

    await waitFor(() =>
      expect(apiMocks.keepParallelWaggleMember).toHaveBeenCalledWith({
        groupId: GROUP_ID,
        memberId: 'a1',
        removeOtherWorktrees: true,
      }),
    )
  })

  it('names why a worktree stayed when the person asked to remove them', async () => {
    apiMocks.keepParallelWaggleMember.mockResolvedValue({
      status: 'applied',
      keptSessionId: 'session-a1',
      worktrees: {
        removed: 1,
        kept: 1,
        keptReasons: ['notes.txt is marked skip-worktree or assume-unchanged and has edits.'],
      },
    })
    await renderOverview(createGroup(), 'a1')

    const bar = screen.getByRole('region', { name: 'Keep confirmation' })
    fireEvent.click(within(bar).getByRole('checkbox', { name: 'Also remove other worktrees' }))
    fireEvent.click(within(bar).getByRole('button', { name: 'Keep' }))

    await waitFor(() =>
      expect(useUIStore.getState().toastData?.message).toBe(
        '1 worktree was kept on disk. notes.txt is marked skip-worktree or assume-unchanged and has edits.',
      ),
    )
  })

  it('says nothing about worktrees that stay by default', async () => {
    apiMocks.keepParallelWaggleMember.mockResolvedValue({
      status: 'applied',
      keptSessionId: 'session-a1',
      worktrees: { removed: 0, kept: 2, keptReasons: ['It has changes.', 'It has changes.'] },
    })
    const view = await renderOverview(createGroup(), 'a1')

    fireEvent.click(
      within(screen.getByRole('region', { name: 'Keep confirmation' })).getByRole('button', {
        name: 'Keep',
      }),
    )

    await waitFor(() => expect(view.router.state.location.pathname).toBe('/sessions/session-a1'))
    expect(useUIStore.getState().toastData).toBeNull()
  })

  it('goes back to the idle bar on Cancel', async () => {
    const view = await renderOverview(createGroup(), 'a2')

    fireEvent.click(
      within(screen.getByRole('region', { name: 'Keep confirmation' })).getByRole('button', {
        name: 'Cancel',
      }),
    )

    await waitFor(() => expect(view.router.state.location.search).toEqual({}))
  })
})
