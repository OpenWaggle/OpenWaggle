import type { OAuthFlowStatus } from '@shared/types/auth'
import type { ProviderInfo } from '@shared/types/llm'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useAuthStore, useProviderStore } from '@/features/providers/state'
import { usePreferencesStore } from '@/features/settings/state/preferences-store'
import { electronInvokeError, HOST_STOPPING_SENTENCE } from '@/test-utils/electron-invoke-error'
import { ConnectionsSection } from '../sections/ConnectionsSection'

const mocks = vi.hoisted(() => ({
  startOAuth: vi.fn(),
  submitAuthCode: vi.fn(),
  cancelOAuth: vi.fn(),
  disconnectAuth: vi.fn(),
  setProviderApiKey: vi.fn(),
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
vi.mock('../sections/connections/NetworkProxySection', () => ({
  NetworkProxySection: () => <h3>Network proxy</h3>,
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
const OPENROUTER: ProviderInfo = {
  provider: 'openrouter',
  displayName: 'OpenRouter',
  auth: {
    configured: true,
    source: 'api-key',
    apiKeyConfigured: true,
    apiKeySource: 'api-key',
    oauthConnected: false,
    supportsApiKey: true,
    supportsOAuth: false,
  },
  models: [],
}

function showCodex(connected: boolean, status?: OAuthFlowStatus) {
  useAuthStore.setState({
    oauthStatuses: status ? { 'openai-codex': status } : {},
    authAccounts: {
      'openai-codex': {
        provider: 'openai-codex',
        connected,
        label: connected ? 'user@example.com' : 'Not connected',
      },
    },
  })
  render(<ConnectionsSection />)
  fireEvent.click(screen.getByRole('button', { name: /OAuth Providers/i }))
}

function openOpenRouterKey() {
  render(<ConnectionsSection />)
  fireEvent.click(screen.getByRole('button', { name: /API Key Providers/i }))
  fireEvent.click(screen.getByRole('button', { name: 'Edit OpenRouter API key' }))
}

async function expectOnlyTheHostSentence() {
  expect(await screen.findByRole('alert')).toHaveTextContent(HOST_STOPPING_SENTENCE)
  expect(screen.getByRole('alert')).not.toHaveTextContent('Error invoking remote method')
}

/*
 * QA round 2: saving an API key, sending a sign-in code, cancelling a sign-in and disconnecting
 * dropped a refusal silently (a `void` promise with no catch). Each now shows the Host's sentence
 * in the provider's row.
 */
describe('ConnectionsSection when the Session Host refuses', () => {
  beforeEach(() => {
    for (const mock of Object.values(mocks)) mock.mockClear()
    mocks.getAuthAccountInfo.mockResolvedValue({
      provider: 'openai-codex',
      connected: false,
      label: 'Not connected',
    })
    usePreferencesStore.setState({
      ...usePreferencesStore.getInitialState(),
      settings: DEFAULT_SETTINGS,
      isLoaded: true,
      loadError: null,
    })
    useProviderStore.setState({
      ...useProviderStore.getInitialState(),
      providerModels: [CODEX, OPENROUTER],
    })
    useAuthStore.setState({ ...useAuthStore.getInitialState(), oauthStatuses: {} })
  })

  it('shows only the Host sentence when a sign-in is refused', async () => {
    mocks.startOAuth.mockRejectedValueOnce(electronInvokeError('auth:start-oauth'))
    showCodex(false)

    fireEvent.click(screen.getByRole('switch', { name: 'Connect OpenAI Codex' }))

    expect(await screen.findByText(HOST_STOPPING_SENTENCE)).toBeInTheDocument()
    expect(screen.queryByText(/Error invoking remote method/u)).not.toBeInTheDocument()
  })

  it('keeps the key in the field and says why when saving it is refused', async () => {
    mocks.setProviderApiKey.mockRejectedValueOnce(electronInvokeError('auth:set-api-key'))
    openOpenRouterKey()
    const field = screen.getByPlaceholderText(/Enter a new OpenRouter key/u)

    fireEvent.change(field, { target: { value: 'sk-or-new' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await expectOnlyTheHostSentence()
    expect(field).toHaveValue('sk-or-new')
    expect(mocks.setProviderApiKey).toHaveBeenCalledWith('openrouter', 'sk-or-new')
  })

  it('says why when clearing a stored key is refused', async () => {
    mocks.setProviderApiKey.mockRejectedValueOnce(electronInvokeError('auth:set-api-key'))
    openOpenRouterKey()

    fireEvent.click(screen.getByRole('button', { name: 'Clear' }))

    await expectOnlyTheHostSentence()
    expect(screen.getByPlaceholderText(/Enter a new OpenRouter key/u)).toBeInTheDocument()
  })

  it('keeps the code in the field and says why when sending it is refused', async () => {
    mocks.submitAuthCode.mockRejectedValueOnce(electronInvokeError('auth:submit-code'))
    showCodex(false, {
      type: 'awaiting-code',
      provider: 'openai-codex',
      prompt: { message: 'Paste the authorization code' },
    })
    const field = screen.getByRole('textbox', { name: 'Paste the authorization code' })

    fireEvent.change(field, { target: { value: 'code#state' } })
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }))

    await expectOnlyTheHostSentence()
    expect(field).toHaveValue('code#state')
  })

  it('says why when cancelling a sign-in is refused', async () => {
    mocks.cancelOAuth.mockRejectedValueOnce(electronInvokeError('auth:cancel-oauth'))
    showCodex(false, { type: 'in-progress', provider: 'openai-codex' })

    fireEvent.click(screen.getByRole('switch', { name: 'Cancel OpenAI Codex sign in' }))

    await expectOnlyTheHostSentence()
  })

  it('says why when disconnecting is refused', async () => {
    mocks.disconnectAuth.mockRejectedValueOnce(electronInvokeError('auth:disconnect'))
    showCodex(true)

    fireEvent.click(screen.getByRole('switch', { name: 'Disconnect OpenAI Codex' }))

    await expectOnlyTheHostSentence()
    expect(screen.getByText('Connected')).toBeInTheDocument()
  })

  it('drops a refused cancel once the sign-in it could not stop finishes', async () => {
    mocks.cancelOAuth.mockRejectedValueOnce(electronInvokeError('auth:cancel-oauth'))
    showCodex(false, { type: 'in-progress', provider: 'openai-codex' })
    fireEvent.click(screen.getByRole('switch', { name: 'Cancel OpenAI Codex sign in' }))
    await expectOnlyTheHostSentence()

    act(() => {
      useAuthStore.setState({
        oauthStatuses: { 'openai-codex': { type: 'success' } },
        authAccounts: {
          'openai-codex': { provider: 'openai-codex', connected: true, label: 'user@example.com' },
        },
      })
    })

    expect(await screen.findByText('Connected')).toBeInTheDocument()
    expect(screen.queryByText(HOST_STOPPING_SENTENCE)).not.toBeInTheDocument()
  })

  it('drops a refused disconnect when a new sign-in starts, even one that fails the same way', async () => {
    mocks.disconnectAuth.mockRejectedValueOnce(electronInvokeError('auth:disconnect'))
    mocks.startOAuth.mockRejectedValueOnce(
      electronInvokeError('auth:start-oauth', 'The sign-in page could not open.'),
    )
    mocks.getAuthAccountInfo.mockResolvedValue({
      provider: 'openai-codex',
      connected: true,
      label: 'user@example.com',
    })
    showCodex(true, { type: 'error', message: 'The last sign-in failed.' })
    fireEvent.click(screen.getByRole('switch', { name: 'Disconnect OpenAI Codex' }))
    await expectOnlyTheHostSentence()

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))

    expect(await screen.findByText('The sign-in page could not open.')).toBeInTheDocument()
    expect(screen.queryByText(HOST_STOPPING_SENTENCE)).not.toBeInTheDocument()
    expect(mocks.startOAuth).toHaveBeenCalledWith('openai-codex')
  })
})
