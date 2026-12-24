import { SupportedModelId } from '@shared/types/brand'
import type { ProviderInfo } from '@shared/types/llm'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useAuthStore, useProviderStore } from '@/features/providers/state'
import { usePreferencesStore } from '@/features/settings/state/preferences-store'
import { ConnectionsSection } from '../sections/ConnectionsSection'

vi.mock('../sections/connections/SourceControlSection', () => ({
  SourceControlSection: () => <h3>Source control</h3>,
}))
vi.mock('../sections/connections/NetworkProxySection', () => ({
  NetworkProxySection: () => <h3>Network proxy</h3>,
}))
vi.mock('../sections/connections/DefaultModelSection', () => ({
  DefaultModelSection: () => <h3>Default model</h3>,
}))

const PROVIDER_MODELS: ProviderInfo[] = [
  {
    provider: 'openai-codex',
    displayName: 'OpenAI Codex',
    auth: {
      configured: true,
      source: 'oauth',
      apiKeyConfigured: false,
      apiKeySource: 'none',
      oauthConnected: true,
      supportsApiKey: false,
      supportsOAuth: true,
    },
    models: [
      {
        id: SupportedModelId('openai-codex/gpt-5.4'),
        modelId: 'gpt-5.4',
        name: 'GPT 5.4',
        provider: 'openai-codex',
        available: true,
        availableThinkingLevels: ['off', 'minimal', 'low', 'medium', 'high', 'xhigh'],
      },
    ],
  },
  {
    provider: 'openrouter',
    displayName: 'OpenRouter',
    auth: {
      configured: false,
      source: 'none',
      apiKeyConfigured: false,
      apiKeySource: 'none',
      oauthConnected: false,
      supportsApiKey: true,
      supportsOAuth: false,
    },
    models: [
      {
        id: SupportedModelId('openrouter/openai/gpt-5.4'),
        modelId: 'openai/gpt-5.4',
        name: 'GPT 5.4',
        provider: 'openrouter',
        available: false,
        availableThinkingLevels: ['off', 'minimal', 'low', 'medium', 'high', 'xhigh'],
      },
    ],
  },
]

describe('ConnectionsSection', () => {
  beforeEach(() => {
    usePreferencesStore.setState({
      ...usePreferencesStore.getInitialState(),
      settings: DEFAULT_SETTINGS,
      isLoaded: true,
      loadError: null,
    })
    useProviderStore.setState({
      ...useProviderStore.getInitialState(),
      providerModels: PROVIDER_MODELS,
    })
    useAuthStore.setState({
      ...useAuthStore.getInitialState(),
      authAccounts: {
        'openai-codex': {
          provider: 'openai-codex',
          connected: true,
          label: 'user@example.com',
        },
      },
    })
  })

  it('includes the Source control group', () => {
    render(<ConnectionsSection />)

    expect(screen.getByRole('heading', { name: 'Source control' })).toBeInTheDocument()
  })

  it('renders auth method groups collapsed by default', () => {
    render(<ConnectionsSection />)

    expect(screen.getByRole('heading', { name: 'API Key Providers' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'OAuth Providers' })).toBeInTheDocument()
    expect(screen.queryByText('OAuth active')).not.toBeInTheDocument()
    expect(screen.queryByText('Connected')).not.toBeInTheDocument()
  })

  it('renders API-key provider rows from the catalog when expanded', () => {
    render(<ConnectionsSection />)

    fireEvent.click(screen.getByRole('button', { name: /API Key Providers/i }))

    expect(
      screen.queryByRole('button', { name: 'Edit OpenAI Codex API key' }),
    ).not.toBeInTheDocument()
    expect(screen.getAllByText('OpenRouter').length).toBeGreaterThan(0)
    expect(screen.queryByText('OAuth active')).not.toBeInTheDocument()
    expect(screen.getAllByText('Not configured')).toHaveLength(1)
  })

  it('renders OAuth rows only for Pi providers that support OAuth', () => {
    render(<ConnectionsSection />)

    fireEvent.click(screen.getByRole('button', { name: /OAuth Providers/i }))

    expect(screen.getByRole('heading', { name: 'OAuth Providers' })).toBeInTheDocument()
    expect(screen.getByText('Connected')).toBeInTheDocument()
    expect(screen.getByText('user@example.com')).toBeInTheDocument()
    expect(screen.queryByText('Not configured')).not.toBeInTheDocument()
  })

  it('collapses auth method groups independently', () => {
    render(<ConnectionsSection />)

    fireEvent.click(screen.getByRole('button', { name: /API Key Providers/i }))
    fireEvent.click(screen.getByRole('button', { name: /OAuth Providers/i }))
    fireEvent.click(screen.getByRole('button', { name: /API Key Providers/i }))

    expect(screen.queryByText('Not configured')).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'OAuth Providers' })).toBeInTheDocument()
    expect(screen.getByText('Connected')).toBeInTheDocument()
  })

  it('starts the Pi OAuth browser flow from the OAuth provider row', () => {
    const startOAuth = vi.fn()
    useAuthStore.setState({
      authAccounts: {
        'openai-codex': {
          provider: 'openai-codex',
          connected: false,
          label: 'Not connected',
        },
      },
      startOAuth,
    })

    render(<ConnectionsSection />)

    fireEvent.click(screen.getByRole('button', { name: /OAuth Providers/i }))
    fireEvent.click(screen.getByRole('switch', { name: 'Connect OpenAI Codex' }))

    expect(startOAuth).toHaveBeenCalledWith('openai-codex')
  })

  it('keeps the OAuth toggle enabled during authentication so users can cancel', () => {
    const cancelOAuth = vi.fn()
    useAuthStore.setState({
      authAccounts: {
        'openai-codex': {
          provider: 'openai-codex',
          connected: false,
          label: 'Not connected',
        },
      },
      oauthStatuses: {
        'openai-codex': { type: 'awaiting-code', provider: 'openai-codex' },
      },
      cancelOAuth,
    })

    render(<ConnectionsSection />)

    fireEvent.click(screen.getByRole('button', { name: /OAuth Providers/i }))
    const toggle = screen.getByRole('switch', { name: 'Cancel OpenAI Codex sign in' })

    expect(toggle).toHaveAttribute('aria-disabled', 'false')
    fireEvent.click(toggle)
    expect(cancelOAuth).toHaveBeenCalledWith('openai-codex')
  })

  it("shows a copy-code sign-in's own prompt and the link to open in another browser", () => {
    useAuthStore.setState({
      authAccounts: {
        'openai-codex': { provider: 'openai-codex', connected: false, label: 'Not connected' },
      },
      oauthStatuses: {
        'openai-codex': {
          type: 'awaiting-code',
          provider: 'openai-codex',
          authUrl: 'https://example.test/authorize',
          instructions: 'Open the link in any browser, then paste the code it shows.',
          prompt: { message: 'Paste the authorization code', placeholder: 'code#state' },
        },
      },
    })

    render(<ConnectionsSection />)
    fireEvent.click(screen.getByRole('button', { name: /OAuth Providers/i }))

    expect(
      screen.getByText('Open the link in any browser, then paste the code it shows.'),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Copy sign-in link' })).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Paste the authorization code' })).toHaveAttribute(
      'placeholder',
      'code#state',
    )
  })

  it('masks a secret the sign-in asks for', () => {
    useAuthStore.setState({
      authAccounts: {
        'openai-codex': { provider: 'openai-codex', connected: false, label: 'Not connected' },
      },
      oauthStatuses: {
        'openai-codex': {
          type: 'awaiting-code',
          provider: 'openai-codex',
          prompt: { message: 'Paste your token', secret: true },
        },
      },
    })

    render(<ConnectionsSection />)
    fireEvent.click(screen.getByRole('button', { name: /OAuth Providers/i }))

    expect(screen.getByLabelText('Paste your token')).toHaveAttribute('type', 'password')
  })

  it('keeps OAuth error text at full contrast', () => {
    useAuthStore.setState({
      oauthStatuses: {
        'openai-codex': { type: 'error', message: 'Sign in failed' },
      },
    })

    render(<ConnectionsSection />)
    fireEvent.click(screen.getByRole('button', { name: /OAuth Providers/i }))

    expect(screen.getByText('Sign in failed')).toHaveClass('text-error-text')
    const retry = screen.getByRole('button', { name: 'Try again' })
    expect(retry).toHaveClass('text-error-text')
    expect(retry).not.toHaveClass('hover:text-error-text/80')
  })

  it('renders Pi OAuth selection choices and submits the selected option', () => {
    const submitAuthCode = vi.fn()
    useAuthStore.setState({
      authAccounts: {
        'openai-codex': {
          provider: 'openai-codex',
          connected: false,
          label: 'Not connected',
        },
      },
      oauthStatuses: {
        'openai-codex': {
          type: 'awaiting-selection',
          provider: 'openai-codex',
          selection: {
            message: 'Choose a sign-in method',
            options: [
              { id: 'browser', label: 'Browser login' },
              { id: 'device-code', label: 'Device code' },
            ],
          },
        },
      },
      submitAuthCode,
    })

    render(<ConnectionsSection />)

    fireEvent.click(screen.getByRole('button', { name: /OAuth Providers/i }))
    fireEvent.click(screen.getByRole('button', { name: 'Device code' }))

    expect(screen.getByText('Choose a sign-in method')).toBeInTheDocument()
    expect(submitAuthCode).toHaveBeenCalledWith('openai-codex', 'device-code')
  })

  it('renders all catalog models in settings regardless of availability', () => {
    render(<ConnectionsSection />)

    expect(screen.getByRole('heading', { name: 'Available Models' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /All providers/ }))

    expect(screen.getAllByText('GPT 5.4')).toHaveLength(2)
    expect(screen.getByText('Auth required')).toBeInTheDocument()
  })

  it('renders an empty catalog message when no providers are reported', () => {
    useProviderStore.setState({
      ...useProviderStore.getInitialState(),
      providerModels: [],
    })

    render(<ConnectionsSection />)

    expect(screen.getByText(/no providers or models were reported/i)).toBeInTheDocument()
  })

  it('says no sign-in providers are available without naming the runtime', () => {
    useProviderStore.setState({
      ...useProviderStore.getInitialState(),
      providerModels: PROVIDER_MODELS.filter((info) => !info.auth.supportsOAuth),
    })

    render(<ConnectionsSection />)
    fireEvent.click(screen.getByRole('button', { name: /OAuth Providers/i }))

    expect(screen.getByText('No sign-in providers are available.')).toBeInTheDocument()
  })
})
