import { fireEvent, waitFor, within } from '@testing-library/react'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  catalogProvider,
  ENV_ANTHROPIC,
  PI_ANTHROPIC_MODEL_IDS,
} from '@/test-utils/first-run-fixtures'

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

/** Anthropic signed in with a subscription. */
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

/*
 * The welcome dialog with the app root's useAutomaticModels, as a new install runs them: the
 * paths where the dialog is skipped, and where both write models at once.
 */
describe('the first-run dialog with the app root', () => {
  beforeAll(async () => {
    await import('@/features/settings/components')
  }, SETTINGS_VIEW_IMPORT_TIMEOUT_MS)

  beforeEach(() => {
    resetFirstRun(apiMock)
    usePreferencesStore.setState({ isLoaded: true })
  })

  it("turns on Pi's default when a provider is connected after Skip for now", async () => {
    await renderWelcome(null, [], { withAppRoot: true })
    fireEvent.click(within(await dialog()).getByRole('button', { name: 'Skip for now' }))
    expect(apiMock.setEnabledModels).not.toHaveBeenCalled()

    // Settings › Connections saved a key, and the window read the catalog again.
    showProviders([ENV_ANTHROPIC])

    await waitFor(() => expect(enabledModels()).toEqual(['anthropic/claude-opus-5-5']))
  })

  it('keeps every provider found at launch, with the dialog and the root writing together', async () => {
    showProviders([ENV_OPENAI, SIGNED_IN_ANTHROPIC])
    await renderWelcome(null, [], { withAppRoot: true })
    await waitFor(async () => expect(await pageTitle()).toBe('2. Choose your models'))

    await waitFor(() =>
      expect([...enabledModels()].sort()).toEqual([
        'anthropic/claude-opus-5-5',
        'openai/gpt-6.2-sol',
      ]),
    )
    expect(within(await dialog()).getByRole('status')).toHaveTextContent(
      'New sessions start on claude-opus-5-5',
    )
  })
})
