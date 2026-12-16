import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { catalogProvider, ENV_ANTHROPIC, NOT_CONNECTED } from '@/test-utils/first-run-fixtures'
const { apiMock } = vi.hoisted(() => ({
  apiMock: {
    detectOllama: vi.fn(),
    connectOllama: vi.fn(),
    prepareSampleProject: vi.fn(),
    setEnabledModels: vi.fn(),
    getProviderModels: vi.fn(),
    getAuthAccountInfos: vi.fn(),
    startOAuth: vi.fn(),
    getUsageStatisticsHeardFromQuestion: vi.fn(),
    answerUsageStatisticsHeardFrom: vi.fn(),
    previewMcpImports: vi.fn(),
    applyMcpImports: vi.fn(),
    updateSettings: vi.fn(),
    discoverAgentDefinitionImports: vi.fn(),
    manageAgentDefinitions: vi.fn(),
  },
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi(apiMock),
}))

import { useFirstRunStore } from '@/features/onboarding/state'
import { useProviderStore } from '@/features/providers/state'
import { usePreferencesStore } from '@/features/settings'
import {
  DIALOG,
  dialog,
  HEARD_FROM,
  pageTitle,
  renderWelcome,
  resetFirstRun,
  SETTINGS_VIEW_IMPORT_TIMEOUT_MS,
  showProviders,
  showSessions,
} from './first-run-dialog.test-harness'

describe('the first-run dialog: when it opens, and its provider page', () => {
  beforeAll(async () => {
    await import('@/features/settings/components')
  }, SETTINGS_VIEW_IMPORT_TIMEOUT_MS)

  beforeEach(() => resetFirstRun(apiMock))

  it('opens on the provider page: subscription sign-in first, then API keys with a link to get one', async () => {
    await renderWelcome()

    const modal = await dialog()
    expect(await pageTitle()).toBe('1. Connect a model provider')
    // Anthropic's subscription comes before GitHub Copilot's, as ordered for first runs.
    expect(
      within(modal)
        .getAllByRole('switch')
        .map((toggle) => toggle.getAttribute('aria-label')),
    ).toEqual(['Connect Anthropic', 'Connect GitHub Copilot'])
    expect(within(modal).getByRole('link', { name: 'Get a Google API key' })).toHaveAttribute(
      'href',
      'https://aistudio.google.com/apikey',
    )
    // OpenAI has no key page in this catalog, so only Show all lists it.
    expect(within(modal).queryByRole('button', { name: 'Paste a OpenAI API key' })).toBeNull()
    expect(within(modal).getByRole('button', { name: 'Next' })).toBeDisabled()
    // The heard-from question waits for the last page; the Welcome screen asks nothing.
    expect(screen.queryByRole('region', { name: HEARD_FROM })).toBeNull()
  })

  it('lists and searches every provider Pi reports, sending one that needs more than a key to Settings', async () => {
    const { router } = await renderWelcome()

    const modal = await dialog()
    fireEvent.click(within(modal).getByRole('button', { name: 'Show all 5 providers' }))

    expect(
      within(modal).getByRole('button', { name: 'Paste a OpenAI API key' }),
    ).toBeInTheDocument()
    const search = within(modal).getByRole('searchbox', { name: 'Search providers' })
    fireEvent.change(search, { target: { value: 'goo' } })
    expect(within(modal).queryByRole('button', { name: 'Paste a OpenAI API key' })).toBeNull()
    expect(
      within(modal).getByRole('button', { name: 'Paste a Google API key' }),
    ).toBeInTheDocument()
    fireEvent.change(search, { target: { value: 'nothing like it' } })
    expect(within(modal).getByText('No provider matches “nothing like it”.')).toBeInTheDocument()

    fireEvent.change(search, { target: { value: 'acme' } })
    fireEvent.click(within(modal).getByRole('button', { name: 'Set up in Settings' }))

    await waitFor(() => expect(router.state.location.pathname).toBe('/settings/connections'))
    expect(useFirstRunStore.getState().status).toBe('done')
    expect(screen.queryByRole('dialog', { name: DIALOG })).toBeNull()
  })

  it('starts the same sign-in as Settings from a subscription row', async () => {
    apiMock.startOAuth.mockResolvedValue(undefined)
    await renderWelcome()

    fireEvent.click(within(await dialog()).getByRole('switch', { name: 'Connect Anthropic' }))

    await waitFor(() => expect(apiMock.startOAuth).toHaveBeenCalledWith('anthropic'))
  })

  it("turns on Pi's default for a key Pi found on the machine, once, and opens on the Models page", async () => {
    showProviders([ENV_ANTHROPIC])
    await renderWelcome()

    await waitFor(() =>
      expect(apiMock.setEnabledModels).toHaveBeenCalledExactlyOnceWith([
        'anthropic/claude-opus-5-5',
      ]),
    )
    await waitFor(async () => expect(await pageTitle()).toBe('2. Choose your models'))
    const modal = await dialog()
    expect(within(modal).getByRole('checkbox', { name: /claude-opus-5-5/u })).toBeChecked()
    expect(within(modal).getByRole('status')).toHaveTextContent(
      'New sessions start on claude-opus-5-5',
    )
    fireEvent.click(within(modal).getByRole('button', { name: 'Back' }))
    expect(within(modal).getByRole('status')).toHaveTextContent('Connected: Anthropic.')

    // A model the person later turns off is never turned on again.
    act(() => {
      usePreferencesStore.setState({
        settings: { ...usePreferencesStore.getState().settings, enabledModels: [] },
      })
    })
    fireEvent.click(within(modal).getByRole('button', { name: 'Next' }))
    expect(await within(modal).findByText('Pick at least one Anthropic model')).toBeInTheDocument()
    expect(within(modal).getByRole('button', { name: 'Next' })).toBeDisabled()
    expect(apiMock.setEnabledModels).toHaveBeenCalledOnce()
  })

  it('stays on the provider page when a provider connects there, and moves on with Next', async () => {
    await renderWelcome()
    expect(await pageTitle()).toBe('1. Connect a model provider')

    showProviders([ENV_ANTHROPIC])

    await waitFor(() => expect(apiMock.setEnabledModels).toHaveBeenCalledOnce())
    const next = within(await dialog()).getByRole('button', { name: 'Next' })
    await waitFor(() => expect(next).toBeEnabled())
    expect(await pageTitle()).toBe('1. Connect a model provider')
    fireEvent.click(next)
    expect(await pageTitle()).toBe('2. Choose your models')
  })

  it('waits for the first provider catalog read before choosing the page it opens on', async () => {
    act(() => {
      useProviderStore.setState({
        providerModels: [],
        baseProviderModels: [],
        isLoading: false,
        catalogHydrated: false,
      })
    })
    await renderWelcome()
    expect(await within(await dialog()).findByText('Looking for providers…')).toBeInTheDocument()

    showProviders([ENV_ANTHROPIC])

    await waitFor(async () => expect(await pageTitle()).toBe('2. Choose your models'))
  })

  it('asks for a model when the write fails, and tries again the next time the dialog opens', async () => {
    apiMock.setEnabledModels.mockRejectedValueOnce(new Error('settings are read-only'))
    showProviders([ENV_ANTHROPIC])
    const { unmount } = await renderWelcome()
    await waitFor(() => expect(apiMock.setEnabledModels).toHaveBeenCalledOnce())
    expect(
      await within(await dialog()).findByText('Pick at least one Anthropic model'),
    ).toBeInTheDocument()
    expect(useFirstRunStore.getState().autoEnabledProviders).toEqual([])
    unmount()

    await renderWelcome()

    await waitFor(() => expect(apiMock.setEnabledModels).toHaveBeenCalledTimes(2))
    await waitFor(() =>
      expect(useFirstRunStore.getState().autoEnabledProviders).toEqual(['anthropic']),
    )
  })

  it('connects a running Ollama in one click and reads the catalog again', async () => {
    apiMock.detectOllama.mockResolvedValue({ running: true, models: ['qwen2.5-coder:7b'] })
    apiMock.connectOllama.mockResolvedValue({ outcome: 'connected' })
    apiMock.getProviderModels.mockResolvedValue(NOT_CONNECTED)
    await renderWelcome()

    expect(await screen.findByText(/is running with 1 model/u)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Connect Ollama' }))

    await waitFor(() => expect(apiMock.connectOllama).toHaveBeenCalledOnce())
    await waitFor(() => expect(apiMock.getProviderModels).toHaveBeenCalled())
  })

  it('offers no Ollama that Pi already lists', async () => {
    apiMock.detectOllama.mockResolvedValue({ running: true, models: ['phi4'] })
    showProviders([...NOT_CONNECTED, catalogProvider({ provider: 'ollama', models: ['phi4'] })])
    await renderWelcome()

    await dialog()
    expect(apiMock.detectOllama).not.toHaveBeenCalled()
    expect(screen.queryByRole('button', { name: 'Connect Ollama' })).toBeNull()
  })

  it.each([
    [
      { outcome: 'failed', message: '/home/ada/.pi/agent/models.json is not a JSON object.' },
      /not a JSON object/u,
    ],
    [{ outcome: 'already-configured' }, /already has an Ollama entry/u],
  ])('says why Ollama could not be connected (%o)', async (outcome, message) => {
    apiMock.detectOllama.mockResolvedValue({ running: true, models: ['phi4'] })
    apiMock.connectOllama.mockResolvedValue(outcome)
    await renderWelcome()

    fireEvent.click(await screen.findByRole('button', { name: 'Connect Ollama' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(message)
    expect(apiMock.getProviderModels).not.toHaveBeenCalled()
  })

  it('waits for the Session catalog and never opens in a profile that has Sessions', async () => {
    showSessions(0, false)
    await renderWelcome()
    expect(screen.queryByRole('dialog', { name: DIALOG })).toBeNull()

    showSessions(2)

    await waitFor(() => expect(useFirstRunStore.getState().status).toBe('done'))
    showSessions(0)
    expect(screen.queryByRole('dialog', { name: DIALOG })).toBeNull()
  })
})
