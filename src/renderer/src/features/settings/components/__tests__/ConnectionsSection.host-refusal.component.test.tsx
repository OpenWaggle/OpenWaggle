import type { ProviderInfo } from '@shared/types/llm'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useAuthStore, useProviderStore } from '@/features/providers/state'
import { usePreferencesStore } from '@/features/settings/state/preferences-store'
import { electronInvokeError, HOST_STOPPING_SENTENCE } from '@/test-utils/electron-invoke-error'
import { ConnectionsSection } from '../sections/ConnectionsSection'

const mocks = vi.hoisted(() => ({
  startOAuth: vi.fn(),
  getAuthAccountInfo: vi.fn(async () => ({
    provider: 'openai-codex',
    connected: false,
    label: 'Not connected',
  })),
}))
vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi(mocks),
}))
vi.mock('../sections/connections/SourceControlSection', () => ({
  SourceControlSection: () => <h3>Source control</h3>,
}))
vi.mock('../sections/connections/DefaultModelSection', () => ({
  DefaultModelSection: () => <h3>Default model</h3>,
}))

const CODEX: ProviderInfo = {
  provider: 'openai-codex',
  displayName: 'OpenAI Codex',
  auth: {
    configured: false,
    source: 'none',
    apiKeyConfigured: false,
    apiKeySource: 'none',
    oauthConnected: false,
    supportsApiKey: false,
    supportsOAuth: true,
  },
  models: [],
}

describe('ConnectionsSection when the Session Host refuses', () => {
  beforeEach(() => {
    usePreferencesStore.setState({
      ...usePreferencesStore.getInitialState(),
      settings: DEFAULT_SETTINGS,
      isLoaded: true,
      loadError: null,
    })
    useProviderStore.setState({ ...useProviderStore.getInitialState(), providerModels: [CODEX] })
    useAuthStore.setState({
      ...useAuthStore.getInitialState(),
      oauthStatuses: {},
      authAccounts: {
        'openai-codex': { provider: 'openai-codex', connected: false, label: 'Not connected' },
      },
    })
  })

  it('shows only the Host sentence when a sign-in is refused', async () => {
    mocks.startOAuth.mockRejectedValueOnce(electronInvokeError('auth:start-oauth'))
    render(<ConnectionsSection />)

    fireEvent.click(screen.getByRole('button', { name: /OAuth Providers/i }))
    fireEvent.click(screen.getByRole('switch', { name: 'Connect OpenAI Codex' }))

    expect(await screen.findByText(HOST_STOPPING_SENTENCE)).toBeInTheDocument()
    expect(screen.queryByText(/Error invoking remote method/u)).not.toBeInTheDocument()
  })
})
