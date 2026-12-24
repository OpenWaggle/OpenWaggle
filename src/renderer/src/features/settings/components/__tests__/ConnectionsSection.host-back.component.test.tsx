import type { ProviderInfo } from '@shared/types/llm'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useFullProviderCatalog, useProviderCatalogRecovery } from '@/features/providers/hooks'
import { useAuthStore, useProviderStore } from '@/features/providers/state'
import { usePreferencesStore } from '@/features/settings/state/preferences-store'
import { electronInvokeError, HOST_STOPPING_SENTENCE } from '@/test-utils/electron-invoke-error'
import { ConnectionsSection } from '../sections/ConnectionsSection'

const host = vi.hoisted(() => ({
  getSettings: vi.fn(),
  getProviderModels: vi.fn(),
  getAuthAccountInfos: vi.fn(),
  resync: new Set<() => void>(),
}))
vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    getSettings: host.getSettings,
    getProviderModels: host.getProviderModels,
    getAuthAccountInfos: host.getAuthAccountInfos,
    onSessionHostResyncRequired: (callback: () => void) => {
      host.resync.add(callback)
      return () => host.resync.delete(callback)
    },
  }),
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

const SECOND_MS = 1_000
const GROQ: ProviderInfo = {
  provider: 'groq',
  displayName: 'Groq',
  auth: {
    configured: false,
    source: 'none',
    apiKeyConfigured: false,
    apiKeySource: 'none',
    oauthConnected: false,
    supportsApiKey: true,
    supportsOAuth: false,
  },
  models: [],
}

const DEEPSEEK: ProviderInfo = { ...GROQ, provider: 'deepseek', displayName: 'DeepSeek' }

/** Connections in a window whose app root keeps the provider catalog recovering. */
function ConnectionsPage() {
  useProviderCatalogRecovery()
  return <ConnectionsSection />
}

/** The same, opened from Settings, which asks for every provider (SettingsPage). */
function SettingsConnectionsPage() {
  useProviderCatalogRecovery()
  useFullProviderCatalog()
  return <ConnectionsSection />
}

async function advance(milliseconds: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(milliseconds)
  })
}

/** The window's catalog load, refused because the Session Host was stopping. */
async function catalogRefusedWhileStopping() {
  host.getProviderModels.mockRejectedValueOnce(electronInvokeError('providers:get-models'))
  await act(() => useProviderStore.getState().loadProviderModels(DEFAULT_SETTINGS))
}

function providersAlert() {
  return screen.queryByText(/Failed to load providers/u)
}

/*
 * QA round 4: after the Session Host came back, Connections still said "Failed to load providers:
 * Error invoking remote method 'providers:get-models': LocalSessionClientProtocolError: The Session
 * Host is stopping…" 90 s later and after reopening the page, until Retry was pressed.
 */
describe('Connections once the Session Host is back', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: false })
    host.getSettings.mockReset()
    host.getProviderModels.mockReset()
    host.getAuthAccountInfos.mockReset()
    host.resync.clear()
    host.getSettings.mockResolvedValue(DEFAULT_SETTINGS)
    host.getProviderModels.mockResolvedValue([GROQ])
    host.getAuthAccountInfos.mockResolvedValue({})
    usePreferencesStore.setState({
      ...usePreferencesStore.getInitialState(),
      settings: DEFAULT_SETTINGS,
      isLoaded: true,
      loadError: null,
    })
    useProviderStore.setState(useProviderStore.getInitialState(), true)
    useAuthStore.setState(useAuthStore.getInitialState())
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it("shows the Host's sentence without Electron's transport text", async () => {
    render(<ConnectionsPage />)

    await catalogRefusedWhileStopping()

    expect(providersAlert()).toHaveTextContent(
      `Failed to load providers: ${HOST_STOPPING_SENTENCE}`,
    )
    expect(providersAlert()).not.toHaveTextContent(/Error invoking remote method|ProtocolError/u)
  })

  it('loads the providers again when the Host asks the window to read everything again', async () => {
    render(<ConnectionsPage />)
    await catalogRefusedWhileStopping()

    await act(async () => {
      for (const listener of host.resync) listener()
    })

    expect(providersAlert()).not.toBeInTheDocument()
    expect(screen.getByText('API Key Providers')).toBeInTheDocument()
    expect(useProviderStore.getState().providerModels).toEqual([GROQ])
  })

  it('loads the providers again after waiting, backing off while the Host stays away', async () => {
    render(<ConnectionsPage />)
    host.getProviderModels.mockRejectedValueOnce(electronInvokeError('providers:get-models'))
    await catalogRefusedWhileStopping()
    expect(host.getProviderModels).toHaveBeenCalledTimes(1)

    await advance(5 * SECOND_MS)
    expect(host.getProviderModels).toHaveBeenCalledTimes(2)
    expect(providersAlert()).toBeInTheDocument()

    await advance(9 * SECOND_MS)
    expect(host.getProviderModels).toHaveBeenCalledTimes(2)
    await advance(1 * SECOND_MS)

    expect(host.getProviderModels).toHaveBeenCalledTimes(3)
    expect(providersAlert()).not.toBeInTheDocument()
    await advance(60 * SECOND_MS)
    expect(host.getProviderModels).toHaveBeenCalledTimes(3)
  })

  it('does not read again on a timer when waiting cannot heal the failure', async () => {
    render(<ConnectionsPage />)
    host.getProviderModels.mockRejectedValueOnce(new Error('Pi catalog unavailable'))
    await act(() => useProviderStore.getState().loadProviderModels(DEFAULT_SETTINGS))

    await advance(120 * SECOND_MS)

    expect(host.getProviderModels).toHaveBeenCalledTimes(1)
    expect(providersAlert()).toHaveTextContent('Pi catalog unavailable')
  })
  /*
   * Review of QA round 4: opened for the first time during a drain, Connections asked for every
   * provider, was refused, and showed the startup list (only the providers that can run) with no
   * error and no Retry for the whole drain.
   */
  it('says the full list did not load when first opened during a drain, then loads it', async () => {
    host.getProviderModels.mockResolvedValueOnce([GROQ])
    await act(() => useProviderStore.getState().loadProviderModels(DEFAULT_SETTINGS))
    host.getProviderModels.mockRejectedValueOnce(electronInvokeError('providers:get-models'))
    host.getProviderModels.mockResolvedValue([GROQ, DEEPSEEK])

    render(<SettingsConnectionsPage />)
    await advance(0)

    expect(host.getProviderModels).toHaveBeenLastCalledWith(DEFAULT_SETTINGS.projectPath, 'all')
    expect(providersAlert()).toHaveTextContent(HOST_STOPPING_SENTENCE)
    expect(screen.getByRole('button', { name: 'Retry loading providers' })).toBeInTheDocument()
    expect(useProviderStore.getState().providerModels).toEqual([GROQ])
    await advance(5 * SECOND_MS)

    expect(providersAlert()).not.toBeInTheDocument()
    expect(useProviderStore.getState().providerModels).toEqual([GROQ, DEEPSEEK])
  })
  /*
   * Review of QA round 4: each automatic retry cleared the error as it started, so with no list
   * held the alert left and came back every 5 to 60 s, taking focus off Retry and announcing
   * itself again.
   */
  it('keeps the same alert, and focus on Retry, across automatic retries', async () => {
    render(<ConnectionsPage />)
    await catalogRefusedWhileStopping()
    const alert = screen.getByRole('alert')
    const retry = screen.getByRole('button', { name: 'Retry loading providers' })
    retry.focus()

    for (const wait of [5, 10]) {
      let refuse = (_error: Error) => {}
      host.getProviderModels.mockReturnValueOnce(
        new Promise((_resolve, reject) => {
          refuse = reject
        }),
      )
      await advance(wait * SECOND_MS)
      expect(host.getProviderModels).toHaveBeenCalledTimes(wait === 5 ? 2 : 3)
      expect(screen.getByRole('alert')).toBe(alert)
      await act(async () => refuse(electronInvokeError('providers:get-models')))

      expect(screen.getByRole('alert')).toBe(alert)
      expect(retry).toHaveFocus()
    }
  })
})
