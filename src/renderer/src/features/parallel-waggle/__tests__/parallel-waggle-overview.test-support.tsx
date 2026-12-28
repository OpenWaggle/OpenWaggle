import { ParallelWaggleMemberId } from '@shared/types/brand'
import type { ParallelWaggleGroupSummary } from '@shared/types/parallel-waggle'
import { type QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { screen } from '@testing-library/react'
import { useProviderStore } from '@/features/providers/state'
import { usePreferencesStore } from '@/features/settings/state'
import { createRendererQueryClient } from '@/queries/query-client'
import { type MemoryRouterRenderResult, renderInMemoryRouter } from '@/test-utils/memory-router'
import { ParallelWaggleOverview } from '../components/ParallelWaggleOverview'
import { apiMocks } from './parallel-waggle-overview.api-mocks'
import { ENABLED_SETTINGS, GROUP_ID, PROVIDER_MODELS } from './parallel-waggle-groups.test-support'

/** The rendered Overview, with the query client its group list is cached in. */
interface OverviewRender extends MemoryRouterRenderResult {
  readonly client: QueryClient
}

export async function renderOverview(group: ParallelWaggleGroupSummary, keepMemberId?: string) {
  apiMocks.listParallelWaggleGroups.mockResolvedValue([group])
  const client = createRendererQueryClient()
  const view = await renderInMemoryRouter(
    <QueryClientProvider client={client}>
      <ParallelWaggleOverview
        groupId={GROUP_ID}
        keepMemberId={keepMemberId === undefined ? undefined : ParallelWaggleMemberId(keepMemberId)}
      />
    </QueryClientProvider>,
    `/parallel-waggle/${String(GROUP_ID)}`,
  )
  await screen.findAllByRole('article')
  const rendered: OverviewRender = { ...view, client }
  return rendered
}

/** Clears the mocks and loads the provider catalog and settings the Overview's model picker reads. */
export function resetOverviewEnvironment() {
  for (const mock of Object.values(apiMocks)) mock.mockReset()
  // An archive reads its Sessions back by id; the Host lists none of them as active.
  apiMocks.listSessionsByIds.mockResolvedValue([])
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
}
