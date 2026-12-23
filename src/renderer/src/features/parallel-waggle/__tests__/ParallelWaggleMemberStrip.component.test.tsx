import { QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useProviderStore } from '@/features/providers/state'
import { createRendererQueryClient } from '@/queries/query-client'
import { renderInMemoryRouter } from '@/test-utils/memory-router'
import { ActiveParallelWaggleStrip } from '../components/ActiveParallelWaggleStrip'
import {
  attempt,
  createGroup,
  fusion,
  GEMINI,
  GPT,
  GROUP_ID,
  OPUS,
  PROVIDER_MODELS,
} from './parallel-waggle-groups.test-support'

const apiMocks = vi.hoisted(() => ({ listParallelWaggleGroups: vi.fn() }))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi(apiMocks),
}))

const GROUP = createGroup({
  members: [
    fusion('f1', GEMINI),
    attempt('a1', OPUS, 0),
    attempt('a2', GPT, 1),
    attempt('a3', OPUS, 2),
  ],
})

async function renderStrip(path: string) {
  apiMocks.listParallelWaggleGroups.mockResolvedValue([GROUP])
  return renderInMemoryRouter(
    <QueryClientProvider client={createRendererQueryClient()}>
      <ActiveParallelWaggleStrip />
    </QueryClientProvider>,
    path,
  )
}

const tabNames = () =>
  screen
    .getAllByRole('button')
    .map((button) => button.textContent)
    .filter((text) => text !== 'Overview' && text !== 'Keep this')

beforeEach(() => {
  apiMocks.listParallelWaggleGroups.mockReset()
  useProviderStore.setState({
    ...useProviderStore.getInitialState(),
    baseProviderModels: PROVIDER_MODELS,
    providerModels: PROVIDER_MODELS,
  })
})

describe('the member strip under a member Session header', () => {
  it('switches between the Overview, the Fusion first, and each Attempt', async () => {
    const view = await renderStrip('/sessions/session-a2')

    await screen.findByRole('navigation', { name: 'Parallel Waggle members' })
    // The same model twice is told apart by a number.
    expect(tabNames()).toEqual(['Fused · Gemini 3', 'Opus 4 1', 'GPT-5', 'Opus 4 2'])
    expect(screen.getByRole('button', { name: 'GPT-5' })).toHaveAttribute('aria-current', 'page')

    fireEvent.click(screen.getByRole('button', { name: 'Fused · Gemini 3' }))
    await waitFor(() => expect(view.router.state.location.pathname).toBe('/sessions/session-f1'))

    fireEvent.click(screen.getByRole('button', { name: 'Overview' }))
    await waitFor(() =>
      expect(view.router.state.location.pathname).toBe(`/parallel-waggle/${String(GROUP_ID)}`),
    )
  })

  it('opens the Overview with the Keep confirmation for this member on "Keep this"', async () => {
    const view = await renderStrip('/sessions/session-a3')

    fireEvent.click(await screen.findByRole('button', { name: 'Keep this' }))

    await waitFor(() =>
      expect(view.router.state.location.pathname).toBe(`/parallel-waggle/${String(GROUP_ID)}`),
    )
    expect(view.router.state.location.search).toEqual({ keep: 'a3' })
  })

  it('shows nothing for a Session that is in no group', async () => {
    await renderStrip('/sessions/session-other')

    await waitFor(() => expect(apiMocks.listParallelWaggleGroups).toHaveBeenCalled())
    expect(screen.queryByRole('navigation', { name: 'Parallel Waggle members' })).toBeNull()
  })
})
