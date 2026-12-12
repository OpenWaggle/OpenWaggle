import { SupportedModelId } from '@shared/types/brand'
import type { ProviderInfo } from '@shared/types/llm'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useProviderStore } from '@/features/providers/state/provider-store'
import { ModelSelector } from '../ModelSelector/ModelSelector'

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({}),
}))

const SONNET = SupportedModelId('anthropic/claude-sonnet-4-5')

const SETTINGS = { ...DEFAULT_SETTINGS, selectedModel: SONNET, enabledModels: [SONNET] }

const PROVIDER_MODELS: ProviderInfo[] = [
  {
    provider: 'anthropic',
    displayName: 'Anthropic',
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
        id: SONNET,
        modelId: 'claude-sonnet-4-5',
        name: 'Claude Sonnet 4.5',
        provider: 'anthropic',
        available: true,
        availableThinkingLevels: ['off', 'low', 'high'],
      },
    ],
  },
]

function renderSelector(providerModels: ProviderInfo[], title?: string) {
  render(
    <ModelSelector
      value={SONNET}
      onChange={vi.fn()}
      settings={SETTINGS}
      providerModels={providerModels}
      {...(title === undefined ? {} : { disabled: true, title })}
    />,
  )
}

// At 420px and 125% the composer toolbar left the name one letter and a dot ("q."). Below a 20rem
// toolbar the trigger shows the provider's icon only; the name stays in its tooltip and name.
describe('the model picker in a narrow composer toolbar', () => {
  beforeEach(() => {
    useProviderStore.setState({ ...useProviderStore.getInitialState(), catalogHydrated: true })
  })

  it('makes the name sr-only below a 20rem toolbar, kept as its tooltip and accessible name (the layout check measures the icon alone)', () => {
    renderSelector(PROVIDER_MODELS)

    const trigger = screen.getByRole('button', { name: 'Claude Sonnet 4.5' })
    expect(trigger).toHaveAttribute('title', 'Claude Sonnet 4.5')
    expect(screen.getByText('Claude Sonnet 4.5')).toHaveClass('@max-xs/composer-toolbar:sr-only')
  })

  // A Session whose model the catalog did not know showed "q." again at 125% 420px.
  it('gives a model with no provider mark a generic icon shown below a 20rem toolbar, the id kept as its name (the layout check measures it)', () => {
    render(
      <ModelSelector
        value={SupportedModelId('qa-quick/quick-model')}
        onChange={vi.fn()}
        settings={SETTINGS}
        providerModels={PROVIDER_MODELS}
        fallbackLabel="qa-quick/quick-model"
      />,
    )

    const trigger = screen.getByRole('button', { name: 'qa-quick/quick-model' })
    expect(trigger).toHaveAttribute('title', 'qa-quick/quick-model')
    expect(screen.getByText('qa-quick/quick-model')).toHaveClass('@max-xs/composer-toolbar:sr-only')
    expect(trigger.querySelector('.lucide-cpu')).toHaveClass(
      'hidden',
      '@max-xs/composer-toolbar:block',
    )
  })

  // With no model chosen, the one call to action became a chip and a chevron.
  it('keeps "Select model" out of sr-only, with no icon in its place, while no model is chosen', () => {
    render(
      <ModelSelector
        value={undefined}
        onChange={vi.fn()}
        settings={SETTINGS}
        providerModels={PROVIDER_MODELS}
      />,
    )

    const trigger = screen.getByRole('button', { name: 'Select model' })
    expect(screen.getByText('Select model')).not.toHaveClass('@max-xs/composer-toolbar:sr-only')
    expect(trigger.querySelector('.lucide-cpu')).toBeNull()
  })

  it('keeps the reason it is unavailable as the tooltip while disabled', () => {
    renderSelector(PROVIDER_MODELS, 'Locked while the run finishes')

    expect(screen.getByRole('button', { name: 'Claude Sonnet 4.5' })).toHaveAttribute(
      'title',
      'Locked while the run finishes',
    )
  })
})

// A list 220px wide at every scale cut a model's name to "quick-…" at 125%.
it('sets its list size in rem, so the list grows with the interface scale (the layout check measures it)', () => {
  renderSelector(PROVIDER_MODELS)

  fireEvent.click(screen.getByRole('button', { name: 'Claude Sonnet 4.5' }))

  // Its own inline size, as set: jsdom resolves a computed rem at 16px, like a 100% scale.
  const list = screen.getByRole('listbox')
  expect([list.style.width, list.style.maxHeight]).toEqual(['13.75rem', '20rem'])
})
