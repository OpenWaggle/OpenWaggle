import { SupportedModelId } from '@shared/types/brand'
import { fireEvent, waitFor, within } from '@testing-library/react'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { catalogProvider, PI_ANTHROPIC_MODEL_IDS } from '@/test-utils/first-run-fixtures'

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

import { usePreferencesStore } from '@/features/settings'
import {
  dialog,
  pageTitle,
  renderWelcome,
  resetFirstRun,
  SETTINGS_VIEW_IMPORT_TIMEOUT_MS,
  showProviders,
} from './first-run-dialog.test-harness'

/** Anthropic signed in with a subscription, the person's own choice in the dialog. */
const SIGNED_IN_ANTHROPIC = catalogProvider({
  provider: 'anthropic',
  displayName: 'Anthropic',
  source: 'oauth',
  models: PI_ANTHROPIC_MODEL_IDS,
  defaultModelId: 'claude-opus-5-5',
  supportsOAuth: true,
})

/** OpenAI through `OPENAI_API_KEY`, found on the machine. */
const ENV_OPENAI = catalogProvider({
  provider: 'openai',
  displayName: 'OpenAI',
  source: 'environment-or-custom',
  models: ['gpt-5.4', 'gpt-6-sol', 'gpt-6.1-sol', 'gpt-6.2-sol', 'gpt-6.2-astra', 'o3-pro'],
  defaultModelId: 'gpt-6.2-sol',
})

function enabledModels() {
  return usePreferencesStore.getState().settings.enabledModels
}

describe('the first-run dialog: its Models page', () => {
  beforeAll(async () => {
    await import('@/features/settings/components')
  }, SETTINGS_VIEW_IMPORT_TIMEOUT_MS)

  beforeEach(() => resetFirstRun(apiMock))

  it("starts each connected provider on Pi's default, lists the rest, and searches them", async () => {
    showProviders([SIGNED_IN_ANTHROPIC])
    await renderWelcome()
    await waitFor(async () => expect(await pageTitle()).toBe('2. Choose your models'))
    const modal = await dialog()

    await waitFor(() => expect(enabledModels()).toEqual(['anthropic/claude-opus-5-5']))
    expect(within(modal).getByText('· 1 of 18 on')).toBeInTheDocument()
    expect(within(modal).getByText('Pi default')).toBeInTheDocument()
    expect(within(modal).getAllByRole('checkbox')).toHaveLength(6)
    fireEvent.click(within(modal).getByRole('button', { name: 'Show all 18 models' }))
    expect(within(modal).getAllByRole('checkbox')).toHaveLength(18)

    fireEvent.change(within(modal).getByRole('searchbox', { name: 'Search models' }), {
      target: { value: 'sonnet' },
    })
    expect(
      within(modal)
        .getAllByRole('checkbox')
        .map((box) => box.closest('label')?.textContent),
    ).toEqual([
      'claude-sonnet-4-5',
      'claude-sonnet-4-5-20250929',
      'claude-sonnet-4-6',
      'claude-sonnet-5',
      'claude-sonnet-5-5',
    ])
  })

  it('turns models on and off, and saves the Default the person picks', async () => {
    showProviders([SIGNED_IN_ANTHROPIC])
    await renderWelcome()
    await waitFor(async () => expect(await pageTitle()).toBe('2. Choose your models'))
    const modal = await dialog()
    await waitFor(() => expect(enabledModels()).toEqual(['anthropic/claude-opus-5-5']))

    fireEvent.click(within(modal).getByRole('button', { name: 'Show all 18 models' }))
    fireEvent.click(within(modal).getByRole('checkbox', { name: 'claude-sonnet-5-5' }))
    await waitFor(() =>
      expect(enabledModels()).toEqual(['anthropic/claude-opus-5-5', 'anthropic/claude-sonnet-5-5']),
    )
    const defaults = within(modal).getAllByRole('radio', { name: 'Default' })
    expect(defaults).toHaveLength(2)
    const [, sonnetDefault] = defaults
    if (!sonnetDefault) throw new Error('no Default choice for claude-sonnet-5-5')
    fireEvent.click(sonnetDefault)
    await waitFor(() =>
      expect(usePreferencesStore.getState().settings.selectedModel).toBe(
        'anthropic/claude-sonnet-5-5',
      ),
    )
    expect(within(modal).getByRole('status')).toHaveTextContent(
      'New sessions start on claude-sonnet-5-5',
    )

    fireEvent.click(within(modal).getByRole('checkbox', { name: 'claude-opus-5-5' }))
    fireEvent.click(within(modal).getByRole('checkbox', { name: 'claude-sonnet-5-5' }))
    await waitFor(() => expect(enabledModels()).toEqual([]))
    expect(within(modal).getByText('Pick at least one Anthropic model')).toBeInTheDocument()
    expect(within(modal).getByRole('button', { name: 'Next' })).toBeDisabled()
  })

  it('makes the provider the person signed in to the default, not a key found on the machine', async () => {
    showProviders([ENV_OPENAI])
    usePreferencesStore.setState({
      settings: {
        ...usePreferencesStore.getState().settings,
        enabledModels: [SupportedModelId('openai/gpt-6.2-sol')],
      },
    })
    await renderWelcome()
    showProviders([ENV_OPENAI, SIGNED_IN_ANTHROPIC])
    await waitFor(async () => expect(await pageTitle()).toBe('2. Choose your models'))
    const modal = await dialog()

    await waitFor(() =>
      expect(enabledModels()).toEqual(['openai/gpt-6.2-sol', 'anthropic/claude-opus-5-5']),
    )
    expect(within(modal).getByRole('status')).toHaveTextContent(
      'New sessions start on claude-opus-5-5',
    )
    fireEvent.click(within(modal).getByRole('button', { name: 'Next' }))

    await waitFor(() =>
      expect(usePreferencesStore.getState().settings.selectedModel).toBe(
        'anthropic/claude-opus-5-5',
      ),
    )
  })

  it('waits for a pick when Pi has no default for a big catalog', async () => {
    showProviders([
      catalogProvider({
        provider: 'acme',
        displayName: 'Acme',
        source: 'api-key',
        models: ['a-1', 'a-2', 'a-3', 'a-4', 'a-5', 'a-6'],
      }),
    ])
    await renderWelcome()
    const modal = await dialog()
    await waitFor(async () => expect(await pageTitle()).toBe('2. Choose your models'))

    expect(within(modal).getByText(/Pi has no default model for Acme/u)).toBeInTheDocument()
    expect(within(modal).getByRole('button', { name: 'Next' })).toBeDisabled()
    expect(apiMock.setEnabledModels).not.toHaveBeenCalled()
    fireEvent.click(within(modal).getByRole('checkbox', { name: 'a-3' }))
    await waitFor(() => expect(within(modal).getByRole('button', { name: 'Next' })).toBeEnabled())
  })
})
