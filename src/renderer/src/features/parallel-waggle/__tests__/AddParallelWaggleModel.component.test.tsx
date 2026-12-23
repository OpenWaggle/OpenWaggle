import { ParallelWaggleMemberId } from '@shared/types/brand'
import { QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useProviderStore } from '@/features/providers/state'
import { usePreferencesStore } from '@/features/settings/state'
import { createRendererQueryClient } from '@/queries/query-client'
import { renderInMemoryRouter } from '@/test-utils/memory-router'
import { ParallelWaggleOverview } from '../components/ParallelWaggleOverview'
import {
  attempt,
  createGroup,
  ENABLED_SETTINGS,
  GEMINI,
  GPT,
  GROUP_ID,
  OPUS,
  PROVIDER_MODELS,
} from './parallel-waggle-groups.test-support'

const apiMocks = vi.hoisted(() => ({
  listParallelWaggleGroups: vi.fn(),
  addParallelWaggleAttempt: vi.fn(),
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi(apiMocks),
}))

beforeEach(() => {
  for (const mock of Object.values(apiMocks)) mock.mockReset()
  useProviderStore.setState({
    ...useProviderStore.getInitialState(),
    baseProviderModels: PROVIDER_MODELS,
    providerModels: PROVIDER_MODELS,
  })
  usePreferencesStore.setState({
    ...usePreferencesStore.getInitialState(),
    settings: ENABLED_SETTINGS,
    isLoaded: true,
  })
})

describe('Add model on the Overview', () => {
  it('adds an Attempt of the chosen model and shows the group the Host answers with', async () => {
    const before = createGroup({ members: [attempt('a1', OPUS, 0), attempt('a2', GPT, 1)] })
    const after = createGroup({
      members: [attempt('a1', OPUS, 0), attempt('a2', GPT, 1), attempt('a3', GEMINI, 2)],
    })
    apiMocks.listParallelWaggleGroups.mockResolvedValue([before])
    apiMocks.addParallelWaggleAttempt.mockResolvedValue({
      status: 'applied',
      group: after,
      createdMemberIds: [ParallelWaggleMemberId('a3')],
    })
    await renderInMemoryRouter(
      <QueryClientProvider client={createRendererQueryClient()}>
        <ParallelWaggleOverview groupId={GROUP_ID} keepMemberId={undefined} />
      </QueryClientProvider>,
      `/parallel-waggle/${String(GROUP_ID)}`,
    )
    expect(await screen.findByText('2 attempts')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Add model' }))
    const dialog = await screen.findByRole('dialog', { name: 'Add model' })
    fireEvent.change(within(dialog).getByRole('combobox', { name: 'Model' }), {
      target: { value: String(GEMINI) },
    })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add attempt' }))

    expect(await screen.findByText('3 attempts')).toBeInTheDocument()
    expect(apiMocks.addParallelWaggleAttempt).toHaveBeenCalledWith(
      expect.objectContaining({
        groupId: GROUP_ID,
        selection: { model: GEMINI, thinkingLevel: 'medium', attempts: 1 },
      }),
    )
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add model' })).toBeNull())
  })
})
