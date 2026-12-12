import { SupportedModelId } from '@shared/types/brand'
import type { ProviderInfo } from '@shared/types/llm'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useProviderStore } from '@/features/providers/state/provider-store'
import { ModelSelector } from '../ModelSelector/ModelSelector'
import { Button } from '@/shared/ui/Button'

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

const send = vi.fn()

function renderSelector() {
  render(
    <>
      <ModelSelector
        value={SONNET}
        onChange={vi.fn()}
        settings={SETTINGS}
        providerModels={PROVIDER_MODELS}
      />
      <Button variant="unstyled" onClick={send}>
        Send
      </Button>
    </>,
  )
  return screen.getByRole('button', { name: 'Claude Sonnet 4.5' })
}

describe('a press outside the model list', () => {
  beforeEach(() => {
    send.mockReset()
    useProviderStore.setState({ ...useProviderStore.getInitialState(), catalogHydrated: true })
  })

  it.each([
    ['mouse', '[MouseLeft]'],
    ['touch', '[TouchA]'],
  ])('with a %s, closes the list and does not send', async (_input, keys) => {
    const user = userEvent.setup()
    renderSelector()
    await user.click(screen.getByRole('button', { name: 'Claude Sonnet 4.5' }))
    expect(screen.getByRole('listbox')).toBeInTheDocument()

    await user.pointer({ keys, target: screen.getByRole('button', { name: 'Send' }) })

    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
    expect(send).not.toHaveBeenCalled()
  })

  it('returns focus to the picker, where Escape returns it', async () => {
    const user = userEvent.setup()
    const trigger = renderSelector()
    await user.click(trigger)
    screen.getByRole('option', { name: 'Claude Sonnet 4.5' }).focus()

    await user.click(screen.getByRole('button', { name: 'Send' }))

    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
    expect(trigger).toHaveFocus()
  })
})
