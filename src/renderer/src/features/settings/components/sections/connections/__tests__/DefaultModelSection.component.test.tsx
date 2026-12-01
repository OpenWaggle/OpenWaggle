import { SupportedModelId } from '@shared/types/brand'
import type { ProviderInfo } from '@shared/types/llm'
import type { ProjectPreferencesPayload } from '@shared/types/openwaggle-api-project'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useProviderStore } from '@/features/providers/state'
import { usePreferencesStore } from '@/features/settings/state'
import { DefaultModelSection } from '../DefaultModelSection'

const { apiMock } = vi.hoisted(() => ({
  apiMock: {
    updateSettings: vi.fn(),
    getSettings: vi.fn(),
    getProjectPreferences: vi.fn(),
    setProjectPreferences: vi.fn(),
    selectProjectFolder: vi.fn(),
  },
}))

vi.mock('@/shared/lib/ipc', () => ({ api: apiMock }))

const OPUS = SupportedModelId('anthropic/claude-opus')
const MINI = SupportedModelId('openai/gpt-mini')
const SIGNED_OUT = SupportedModelId('google/gemini')

function provider(
  name: string,
  displayName: string,
  models: readonly { readonly id: SupportedModelId; readonly name: string }[],
) {
  return {
    provider: name,
    displayName,
    auth: {
      configured: true,
      source: 'api-key',
      apiKeyConfigured: true,
      apiKeySource: 'api-key',
      oauthConnected: false,
      supportsApiKey: true,
      supportsOAuth: false,
    },
    models: models.map((model) => ({
      id: model.id,
      modelId: model.id.split('/')[1] ?? model.id,
      name: model.name,
      provider: name,
      available: true,
      availableThinkingLevels: [],
    })),
  } satisfies ProviderInfo
}

/** Each project's file-side settings, as `project-config:get-preferences` returns them. */
const projectFiles = new Map<string, ProjectPreferencesPayload>()

function renderSection(settings: Partial<typeof DEFAULT_SETTINGS> = {}) {
  usePreferencesStore.setState({
    ...usePreferencesStore.getInitialState(),
    settings: {
      ...DEFAULT_SETTINGS,
      selectedModel: MINI,
      enabledModels: [OPUS, MINI],
      ...settings,
    },
    isLoaded: true,
  })
  render(
    <QueryClientProvider client={new QueryClient()}>
      <DefaultModelSection />
    </QueryClientProvider>,
  )
}

function row(projectPath: string) {
  return screen.getByRole('row', { name: new RegExp(projectPath) })
}

describe('Settings > Connections > Default model', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    projectFiles.clear()
    apiMock.updateSettings.mockResolvedValue({ ok: true })
    apiMock.getProjectPreferences.mockImplementation((path: string) =>
      Promise.resolve(projectFiles.get(path) ?? null),
    )
    apiMock.setProjectPreferences.mockImplementation((path: string) => Promise.resolve(path))
    apiMock.getSettings.mockResolvedValue(DEFAULT_SETTINGS)
    useProviderStore.setState({
      ...useProviderStore.getInitialState(),
      providerModels: [
        provider('anthropic', 'Anthropic', [{ id: OPUS, name: 'Claude Opus' }]),
        provider('openai', 'OpenAI', [{ id: MINI, name: 'GPT Mini' }]),
      ],
    })
  })

  it('sets the app-wide Default model from the All projects row', async () => {
    renderSection()

    fireEvent.change(screen.getByRole('combobox', { name: 'Default model for all projects' }), {
      target: { value: OPUS },
    })

    await waitFor(() =>
      expect(apiMock.updateSettings).toHaveBeenCalledWith({ selectedModel: OPUS }),
    )
    expect(usePreferencesStore.getState().settings.selectedModel).toBe(OPUS)
  })

  it('lists projects with a default and says which one a new Session uses', async () => {
    projectFiles.set('/repos/team', { sharedDefaultModel: OPUS })
    renderSection({
      recentProjects: ['/repos/team', '/repos/plain'],
      selectedModelsByProject: { '/repos/mine': SIGNED_OUT },
    })

    await waitFor(() =>
      expect(within(row('/repos/team')).getByText(/Claude Opus · Shared/)).toBeInTheDocument(),
    )
    // A personal default Pi cannot run is skipped for the next one, and the row says why.
    expect(within(row('/repos/mine')).getByText(/GPT Mini · All projects/)).toBeInTheDocument()
    expect(within(row('/repos/mine')).getByText(/not available to you/)).toBeInTheDocument()
    // A project with neither default has no row.
    expect(screen.queryByRole('row', { name: /\/repos\/plain/ })).toBeNull()
  })

  it('says when a shared default is refused by the project’s providers', async () => {
    projectFiles.set('/repos/team', { sharedDefaultModel: OPUS, providers: { anthropic: false } })
    renderSection({ recentProjects: ['/repos/team'] })

    await waitFor(() =>
      expect(
        within(row('/repos/team')).getByText(/refused by this project's providers/),
      ).toBeInTheDocument(),
    )
  })

  it("writes the Shared column into the project's settings file", async () => {
    apiMock.selectProjectFolder.mockResolvedValue('/repos/new')
    renderSection()

    fireEvent.click(screen.getByRole('button', { name: 'Add project' }))
    const shared = await screen.findByRole('combobox', { name: 'Shared default for /repos/new' })
    fireEvent.change(shared, { target: { value: OPUS } })

    await waitFor(() =>
      expect(apiMock.setProjectPreferences).toHaveBeenCalledWith('/repos/new', {
        sharedDefaultModel: OPUS,
      }),
    )
  })

  it('clears only the personal default of a project whose file has none, leaving the repository', async () => {
    renderSection({ selectedModelsByProject: { '/repos/mine': MINI } })

    fireEvent.click(
      await screen.findByRole('button', { name: 'Remove default models for /repos/mine' }),
    )

    await waitFor(() =>
      expect(apiMock.setProjectPreferences).toHaveBeenCalledWith('/repos/mine', {
        personalDefaultModel: null,
      }),
    )
  })

  it('clears only the shared default of a project with no personal one', async () => {
    projectFiles.set('/repos/team', { sharedDefaultModel: OPUS })
    renderSection({ recentProjects: ['/repos/team'] })

    fireEvent.click(
      await screen.findByRole('button', { name: 'Remove default models for /repos/team' }),
    )

    await waitFor(() =>
      expect(apiMock.setProjectPreferences).toHaveBeenCalledWith('/repos/team', {
        sharedDefaultModel: null,
      }),
    )
  })

  it('shows an invalid shared default and clears it with Remove', async () => {
    projectFiles.set('/repos/team', { sharedDefaultModelInvalid: true })
    renderSection({ recentProjects: ['/repos/team'] })

    expect(
      await within(await waitFor(() => row('/repos/team'))).findByText(
        'Invalid value in .openwaggle/settings.json',
      ),
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Remove default models for /repos/team' }))

    await waitFor(() =>
      expect(apiMock.setProjectPreferences).toHaveBeenCalledWith('/repos/team', {
        sharedDefaultModel: null,
      }),
    )
  })

  it('clears an invalid shared default by choosing None', async () => {
    projectFiles.set('/repos/team', { sharedDefaultModelInvalid: true })
    renderSection({ recentProjects: ['/repos/team'] })

    fireEvent.change(
      await screen.findByRole('combobox', { name: 'Shared default for /repos/team' }),
      { target: { value: '' } },
    )

    await waitFor(() =>
      expect(apiMock.setProjectPreferences).toHaveBeenCalledWith('/repos/team', {
        sharedDefaultModel: null,
      }),
    )
  })

  it('keys an added project by the canonical path its saved default is stored under', async () => {
    apiMock.selectProjectFolder.mockResolvedValue('/links/app')
    apiMock.setProjectPreferences.mockResolvedValue('/repos/app')
    apiMock.getSettings.mockResolvedValue({
      ...DEFAULT_SETTINGS,
      selectedModelsByProject: { '/repos/app': OPUS },
    })
    renderSection()

    fireEvent.click(screen.getByRole('button', { name: 'Add project' }))
    fireEvent.change(
      await screen.findByRole('combobox', { name: 'Personal default for /links/app' }),
      { target: { value: OPUS } },
    )

    // One row, under the canonical path, showing what was saved.
    await waitFor(() =>
      expect(screen.getByRole('combobox', { name: 'Personal default for /repos/app' })).toHaveValue(
        OPUS,
      ),
    )
    expect(screen.queryByRole('combobox', { name: 'Personal default for /links/app' })).toBeNull()
    expect(screen.getAllByRole('button', { name: /^Remove default models for / })).toHaveLength(1)
  })

  it('shows an alias and its canonical path as one row, under the canonical path', async () => {
    projectFiles.set('/links/app', { sharedDefaultModel: OPUS })
    projectFiles.set('/repos/app', { sharedDefaultModel: OPUS })
    renderSection({
      recentProjects: ['/links/app'],
      selectedModelsByProject: { '/repos/app': MINI },
      projectPathAliases: { '/links/app': '/repos/app' },
    })

    await waitFor(() =>
      expect(screen.getByRole('combobox', { name: 'Shared default for /repos/app' })).toHaveValue(
        OPUS,
      ),
    )
    expect(screen.getByRole('combobox', { name: 'Personal default for /repos/app' })).toHaveValue(
      MINI,
    )
    expect(screen.getAllByRole('button', { name: /^Remove default models for / })).toHaveLength(1)
  })

  it('adds a picked alias under the canonical path it stands for', async () => {
    apiMock.selectProjectFolder.mockResolvedValue('/links/app')
    renderSection({ projectPathAliases: { '/links/app': '/repos/app' } })

    fireEvent.click(screen.getByRole('button', { name: 'Add project' }))

    expect(
      await screen.findByRole('combobox', { name: 'Personal default for /repos/app' }),
    ).toBeInTheDocument()
  })

  it('removes both of a project’s defaults', async () => {
    projectFiles.set('/repos/team', { sharedDefaultModel: OPUS })
    renderSection({
      recentProjects: ['/repos/team'],
      selectedModelsByProject: { '/repos/team': MINI },
    })
    // Remove clears what the row shows, so it waits for the file's shared value to load.
    await waitFor(() =>
      expect(screen.getByRole('combobox', { name: 'Shared default for /repos/team' })).toHaveValue(
        OPUS,
      ),
    )

    fireEvent.click(screen.getByRole('button', { name: 'Remove default models for /repos/team' }))

    await waitFor(() =>
      expect(apiMock.setProjectPreferences).toHaveBeenCalledWith('/repos/team', {
        personalDefaultModel: null,
        sharedDefaultModel: null,
      }),
    )
  })
})
