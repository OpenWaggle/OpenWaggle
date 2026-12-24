import { ParallelWaggleMemberId } from '@shared/types/brand'
import { QueryClientProvider } from '@tanstack/react-query'
import { useRouterState } from '@tanstack/react-router'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { createRendererQueryClient } from '@/queries/query-client'
import { renderInMemoryRouter } from '@/test-utils/memory-router'
import { ParallelWaggleOverview } from '../components/ParallelWaggleOverview'
import {
  attempt,
  createGroup,
  fusion,
  GPT,
  GROUP_ID,
  OPUS,
} from './parallel-waggle-groups.test-support'
import { apiMocks } from './parallel-waggle-overview.api-mocks'
import { resetOverviewEnvironment } from './parallel-waggle-overview.test-support'

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi(
    (await import('./parallel-waggle-overview.api-mocks')).apiMocks,
  ),
}))

/** The Overview as its route mounts it: `keep` comes from the address, so Cancel closes the bar. */
function RoutedOverview() {
  const keep = useRouterState({
    select: (state) => {
      const value: unknown = Reflect.get(state.location.search, 'keep')
      return typeof value === 'string' ? value : undefined
    },
  })
  return (
    <ParallelWaggleOverview
      groupId={GROUP_ID}
      keepMemberId={keep === undefined ? undefined : ParallelWaggleMemberId(keep)}
    />
  )
}

beforeEach(() => {
  resetOverviewEnvironment()
})

describe('the Keep confirmation', () => {
  it('returns focus to the Keep button it came from on Cancel', async () => {
    apiMocks.listParallelWaggleGroups.mockResolvedValue([
      createGroup({ members: [fusion('f1', GPT), attempt('a1', OPUS, 0), attempt('a2', GPT, 1)] }),
    ])
    const user = userEvent.setup()
    await renderInMemoryRouter(
      <QueryClientProvider client={createRendererQueryClient()}>
        <RoutedOverview />
      </QueryClientProvider>,
      `/parallel-waggle/${String(GROUP_ID)}`,
    )
    const fused = () => screen.getByRole('region', { name: 'Fused result' })
    const keep = await within(
      await screen.findByRole('region', { name: 'Fused result' }),
    ).findByRole('button', { name: 'Keep' })

    // The Fused result's actions are hidden while the bar is open, so its Keep unmounts.
    while (document.activeElement !== keep) await user.tab()
    await user.keyboard('{Enter}')
    const bar = await screen.findByRole('region', { name: 'Keep confirmation' })
    expect(within(fused()).queryByRole('button', { name: 'Keep' })).toBeNull()
    expect(within(bar).getByRole('button', { name: 'Cancel' })).toHaveFocus()

    await user.keyboard('{Enter}')

    await waitFor(() => expect(within(fused()).getByRole('button', { name: 'Keep' })).toHaveFocus())
    expect(screen.queryByRole('region', { name: 'Keep confirmation' })).toBeNull()
  })

  it('closes on Escape, as Cancel does, and keeps the key to itself', async () => {
    apiMocks.listParallelWaggleGroups.mockResolvedValue([
      createGroup({ members: [fusion('f1', GPT), attempt('a1', OPUS, 0), attempt('a2', GPT, 1)] }),
    ])
    const behind = vi.fn()
    window.addEventListener('keydown', behind)
    onTestFinished(() => window.removeEventListener('keydown', behind))
    const user = userEvent.setup()
    await renderInMemoryRouter(
      <QueryClientProvider client={createRendererQueryClient()}>
        <RoutedOverview />
      </QueryClientProvider>,
      `/parallel-waggle/${String(GROUP_ID)}`,
    )
    const fused = () => screen.getByRole('region', { name: 'Fused result' })
    await user.click(
      await within(await screen.findByRole('region', { name: 'Fused result' })).findByRole(
        'button',
        { name: 'Keep' },
      ),
    )
    await screen.findByRole('region', { name: 'Keep confirmation' })

    await user.keyboard('{Escape}')

    await waitFor(() => expect(within(fused()).getByRole('button', { name: 'Keep' })).toHaveFocus())
    expect(screen.queryByRole('region', { name: 'Keep confirmation' })).toBeNull()
    expect(apiMocks.keepParallelWaggleMember).not.toHaveBeenCalled()
    expect(behind).not.toHaveBeenCalled()
  })

  it('ignores Escape while Keep runs, as its disabled Cancel does', async () => {
    apiMocks.listParallelWaggleGroups.mockResolvedValue([
      createGroup({ members: [fusion('f1', GPT), attempt('a1', OPUS, 0), attempt('a2', GPT, 1)] }),
    ])
    apiMocks.keepParallelWaggleMember.mockReturnValue(new Promise(() => undefined))
    const user = userEvent.setup()
    await renderInMemoryRouter(
      <QueryClientProvider client={createRendererQueryClient()}>
        <RoutedOverview />
      </QueryClientProvider>,
      `/parallel-waggle/${String(GROUP_ID)}`,
    )
    await user.click(
      await within(await screen.findByRole('region', { name: 'Fused result' })).findByRole(
        'button',
        { name: 'Keep' },
      ),
    )
    const bar = await screen.findByRole('region', { name: 'Keep confirmation' })
    await user.click(within(bar).getByRole('button', { name: 'Keep' }))
    await waitFor(() => expect(within(bar).getByRole('button', { name: 'Cancel' })).toBeDisabled())

    await user.keyboard('{Escape}')

    expect(screen.getByRole('region', { name: 'Keep confirmation' })).toBeInTheDocument()
  })
})
