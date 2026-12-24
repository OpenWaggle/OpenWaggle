import { LineupId, SessionId, SessionNodeId } from '@shared/types/brand'
import type { Lineup, ParallelWaggleDefaultLineups } from '@shared/types/parallel-waggle'
import { type QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { screen, within } from '@testing-library/react'
import { Suspense } from 'react'
import { type Mock, vi } from 'vitest'
import { useProviderStore } from '@/features/providers/state'
import { usePreferencesStore } from '@/features/settings/state'
import { createRendererQueryClient } from '@/queries/query-client'
import { type MemoryRouterRenderResult, renderInMemoryRouter } from '@/test-utils/memory-router'
import { AskOtherModelsHost } from '../components/AskOtherModelsHost'
import { apiMocks } from './ask-other-models.api-mocks'
import {
  attempt,
  createGroup,
  ENABLED_SETTINGS,
  GEMINI,
  GPT,
  OPUS,
  PROVIDER_MODELS,
} from './parallel-waggle-groups.test-support'

export const SESSION = SessionId('session-1')
export const NODE = SessionNodeId('node-1')
export const PROJECT = '/tmp/openwaggle-project'
export const onClose: Mock = vi.fn()

export function lineup(models: Lineup['models']) {
  return {
    id: LineupId('default'),
    name: 'Default lineup',
    models,
    createdAt: 1,
    updatedAt: 1,
  } satisfies Lineup
}

export function answerDefault(effective: Lineup | null) {
  const answer: ParallelWaggleDefaultLineups = {
    effective,
    ownId: effective?.id ?? null,
    projectId: null,
  }
  apiMocks.getDefaultLineups.mockResolvedValue(answer)
}

export const STARTED = createGroup({
  members: [attempt('a1', OPUS, 0), attempt('a2', GPT, 1), attempt('a3', GEMINI, 2)],
})

export interface PickerRenderResult extends MemoryRouterRenderResult {
  readonly client: QueryClient
}

export async function renderDialog(
  input: { readonly projectPath?: string | null; readonly sourceModel?: typeof OPUS | null } = {},
) {
  const client = createRendererQueryClient()
  const view = await renderInMemoryRouter(
    <QueryClientProvider client={client}>
      <Suspense fallback={null}>
        <AskOtherModelsHost
          sessionId={SESSION}
          messageNodeId={NODE}
          excerpt="Rename the helper to buildPlan."
          projectPath={input.projectPath === undefined ? PROJECT : input.projectPath}
          sourceModel={input.sourceModel === undefined ? OPUS : input.sourceModel}
          onClose={onClose}
        />
      </Suspense>
    </QueryClientProvider>,
    '/sessions/session-1',
  )
  const result: PickerRenderResult = { ...view, client }
  return result
}

export const modelRows = () => screen.queryAllByRole('listitem')
export const picked = () => within(screen.getByRole('list', { name: 'Models to ask' }))

/** Resets the mocks and the stores the picker reads. */
export function resetPickerTest() {
  for (const mock of Object.values(apiMocks)) mock.mockReset()
  onClose.mockReset()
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
