import type { ProviderCredentialState, ProviderInfo } from '@shared/types/llm'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useAuthStore, useProviderStore } from '@/features/providers/state'
import { usePreferencesStore } from '@/features/settings/state/preferences-store'
import { electronInvokeError } from '@/test-utils/electron-invoke-error'
import { ConnectionsSection } from '../sections/ConnectionsSection'

/** A draining Session Host: it admits a key write and refuses the catalog read (ADR 0079). */
const host = vi.hoisted(() => ({
  setProviderApiKey: vi.fn(),
  getSettings: vi.fn(),
  getProviderModels: vi.fn(),
}))
vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi(host),
}))
vi.mock('../sections/connections/SourceControlSection', () => ({
  SourceControlSection: () => <h3>Source control</h3>,
}))
vi.mock('../sections/connections/NetworkProxySection', () => ({
  NetworkProxySection: () => <h3>Network proxy</h3>,
}))
vi.mock('../sections/connections/DefaultModelSection', () => ({
  DefaultModelSection: () => <h3>Default model</h3>,
}))

const NO_KEY: ProviderCredentialState = {
  configured: false,
  source: 'none',
  apiKeyConfigured: false,
  apiKeySource: 'none',
  oauthConnected: false,
}
const STORED_KEY: ProviderCredentialState = {
  configured: true,
  source: 'api-key',
  apiKeyConfigured: true,
  apiKeySource: 'api-key',
  oauthConnected: false,
}
const ENVIRONMENT_KEY: ProviderCredentialState = {
  configured: true,
  source: 'environment-or-custom',
  apiKeyConfigured: true,
  apiKeySource: 'environment-or-custom',
  oauthConnected: false,
}

function apiKeyProvider(provider: string, displayName: string, state: ProviderCredentialState) {
  return {
    provider,
    displayName,
    auth: { ...state, supportsApiKey: true, supportsOAuth: false },
    models: [],
  } satisfies ProviderInfo
}

const CATALOG = [
  apiKeyProvider('deepseek', 'DeepSeek', STORED_KEY),
  apiKeyProvider('groq', 'Groq', NO_KEY),
]

function openKeyEditor(displayName: string) {
  fireEvent.click(screen.getByRole('button', { name: `Edit ${displayName} API key` }))
}

/** The row's status, beside its edit button. */
function rowStatus(displayName: string) {
  return screen.getByRole('button', { name: `Edit ${displayName} API key` }).parentElement
}

/*
 * QA round 4: while the Session Host drained, a saved Groq key and a cleared DeepSeek key reached
 * auth.json, but the rows kept their old state and the page said the providers failed to load:
 * the catalog read that followed each write is refused while the Host drains.
 */
describe('ConnectionsSection writing a key while the Session Host drains', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    host.getSettings.mockResolvedValue(DEFAULT_SETTINGS)
    host.getProviderModels.mockRejectedValue(electronInvokeError('providers:get-models'))
    usePreferencesStore.setState({
      ...usePreferencesStore.getInitialState(),
      settings: DEFAULT_SETTINGS,
      isLoaded: true,
      loadError: null,
    })
    useProviderStore.setState({
      ...useProviderStore.getInitialState(),
      baseProviderModels: CATALOG,
      providerModels: CATALOG,
      catalogScope: 'all',
      catalogHydrated: true,
      loadedCatalog: { scope: 'all', projectPath: DEFAULT_SETTINGS.projectPath },
    })
    useAuthStore.setState(useAuthStore.getInitialState())
    render(<ConnectionsSection />)
    fireEvent.click(screen.getByRole('button', { name: /API Key Providers/i }))
  })

  it('shows a saved key in its row and keeps the list without an error', async () => {
    host.setProviderApiKey.mockResolvedValue(STORED_KEY)
    openKeyEditor('Groq')

    fireEvent.change(screen.getByPlaceholderText('Enter your Groq API key'), {
      target: { value: 'gsk-new' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(rowStatus('Groq')).toHaveTextContent('API key configured'))
    await waitFor(() => expect(host.getProviderModels).toHaveBeenCalled())
    expect(host.setProviderApiKey).toHaveBeenCalledWith('groq', 'gsk-new')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(rowStatus('DeepSeek')).toHaveTextContent('API key configured')
  })

  it.each([
    { name: 'no key', state: NO_KEY, status: 'Not configured' },
    {
      name: 'the environment key that still signs in',
      state: ENVIRONMENT_KEY,
      status: 'Configured outside OpenWaggle',
    },
  ])('shows $name in the row of a cleared key', async ({ state, status }) => {
    host.setProviderApiKey.mockResolvedValue(state)
    openKeyEditor('DeepSeek')

    fireEvent.click(screen.getByRole('button', { name: 'Clear' }))

    await waitFor(() => expect(rowStatus('DeepSeek')).toHaveTextContent(status))
    await waitFor(() => expect(host.getProviderModels).toHaveBeenCalled())
    expect(host.setProviderApiKey).toHaveBeenCalledWith('deepseek', '')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(rowStatus('Groq')).toHaveTextContent('Not configured')
  })
})
