import { SupportedModelId } from '@shared/types/brand'
import type { ProviderInfo } from '@shared/types/llm'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { fireEvent, screen } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { defaultThinkingLevelQueryOptions } from '@/features/chat/hooks'
import { useChatStore } from '@/features/chat/state'
import { useComposerStore } from '@/features/composer/state/composer-store'
import { useProviderStore } from '@/features/providers/state'
import { usePreferencesStore } from '@/features/settings/state'
import { createRendererQueryClient } from '@/queries/query-client'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import { ThinkingLevelMenu } from '../ThinkingLevelMenu'

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    getSettings: vi.fn().mockResolvedValue({}),
    getProviderModels: vi.fn().mockResolvedValue([]),
    getDefaultThinkingLevel: vi.fn().mockResolvedValue('medium'),
  }),
}))

const MODEL = SupportedModelId('openai/gpt-5')

const PROVIDER: ProviderInfo = {
  provider: 'openai',
  displayName: 'OpenAI',
  auth: {
    configured: true,
    source: 'api-key',
    apiKeyConfigured: true,
    apiKeySource: 'api-key',
    oauthConnected: false,
    supportsApiKey: true,
    supportsOAuth: true,
  },
  models: [
    {
      id: MODEL,
      modelId: 'gpt-5',
      name: 'GPT 5',
      provider: 'openai',
      available: true,
      availableThinkingLevels: ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'],
    },
  ],
}

beforeEach(() => {
  useComposerStore.setState(useComposerStore.getInitialState())
  useChatStore.setState(useChatStore.getInitialState())
  usePreferencesStore.setState({
    ...usePreferencesStore.getInitialState(),
    settings: { ...DEFAULT_SETTINGS, selectedModel: MODEL, enabledModels: [MODEL] },
    isLoaded: true,
  })
  useProviderStore.setState({ ...useProviderStore.getInitialState(), providerModels: [PROVIDER] })
})

function renderMenu(label = 'Medium') {
  const client = createRendererQueryClient()
  client.setQueryData(defaultThinkingLevelQueryOptions().queryKey, 'medium')
  renderWithQueryClient(<ThinkingLevelMenu />, client)
  return screen.getByRole('button', { name: `Thinking level: ${label}` })
}

// Popover tells its trigger it opens a menu, and whether it is open, but this trigger is a
// component that dropped both, so a screen reader heard a plain button.
it('tells a screen reader its button opens a menu, and whether the menu is open', () => {
  const trigger = renderMenu()
  expect(trigger).toHaveAttribute('aria-haspopup', 'menu')
  expect(trigger).toHaveAttribute('aria-expanded', 'false')

  fireEvent.click(trigger)

  expect(trigger).toHaveAttribute('aria-expanded', 'true')
  expect(screen.getAllByRole('menuitemradio')).toHaveLength(7)
})

// With touch the levels were 32px rows, their own minimum outranking the 40px every chat menu row
// gets.
it('gives each level pointer-coarse:min-h-touch, a 40px row with touch (the layout check measures it)', () => {
  fireEvent.click(renderMenu())

  for (const level of screen.getAllByRole('menuitemradio')) {
    expect(level).toHaveClass('pointer-coarse:min-h-touch')
  }
})

// The store may still say the menu is open, as it does when the levels go while it shows.
it('reports the menu closed while the model has no known levels to open', () => {
  useProviderStore.setState({ providerModels: [] })
  useComposerStore.getState().openMenu('thinking')

  const trigger = renderMenu('Thinking…')

  expect(trigger).toHaveAttribute('aria-expanded', 'false')
  expect(screen.queryByRole('menu')).not.toBeInTheDocument()
})
