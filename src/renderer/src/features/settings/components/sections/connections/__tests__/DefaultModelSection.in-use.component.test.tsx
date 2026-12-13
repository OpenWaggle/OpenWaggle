import { SupportedModelId } from '@shared/types/brand'
import { screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  EXTENSION_MODEL,
  MINI,
  OPUS,
  projectCatalogs,
  projectFiles,
  provider,
  renderSection,
  resetDefaultModelSection,
  row,
  SIGNED_OUT,
} from './default-model-section.test-support'

const { apiMock } = vi.hoisted(() => ({
  apiMock: {
    updateSettings: vi.fn(),
    getSettings: vi.fn(),
    getProjectPreferences: vi.fn(),
    setProjectPreferences: vi.fn(),
    selectProjectFolder: vi.fn(),
    getProviderModels: vi.fn(),
  },
}))

vi.mock('@/shared/lib/ipc', () => ({ api: apiMock }))

describe('Settings > Connections > Default model > In use', () => {
  beforeEach(() => resetDefaultModelSection(apiMock))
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

  it("says what a new Session in another project starts on with that project's own catalog", async () => {
    // Its extension adds a provider the open project lacks, and it cannot run Claude Opus.
    projectCatalogs.set('/repos/gateway', [
      provider('team-gateway', 'Team Gateway', [{ id: EXTENSION_MODEL, name: 'Gateway Coder' }]),
      provider('openai', 'OpenAI', [{ id: MINI, name: 'GPT Mini' }]),
    ])
    projectFiles.set('/repos/gateway', { sharedDefaultModel: OPUS })
    renderSection({
      projectPath: '/repos/open',
      selectedModelsByProject: {
        '/repos/gateway': EXTENSION_MODEL,
        '/repos/open': OPUS,
      },
    })

    await waitFor(() =>
      expect(
        within(row('/repos/gateway')).getByText(/Gateway Coder · Only me/),
      ).toBeInTheDocument(),
    )
    expect(within(row('/repos/gateway')).queryByText(/skipped/)).toBeNull()
    expect(apiMock.getProviderModels).toHaveBeenCalledWith('/repos/gateway', 'available')
    // The open project's row reads the catalog already loaded for it.
    expect(within(row('/repos/open')).getByText(/Claude Opus · Only me/)).toBeInTheDocument()
    expect(apiMock.getProviderModels).not.toHaveBeenCalledWith('/repos/open', expect.anything())
  })

  it("skips a default another project's own catalog cannot run", async () => {
    projectCatalogs.set('/repos/other', [
      provider('openai', 'OpenAI', [{ id: MINI, name: 'GPT Mini' }]),
    ])
    renderSection({ projectPath: '/repos/open', selectedModelsByProject: { '/repos/other': OPUS } })

    await waitFor(() =>
      expect(within(row('/repos/other')).getByText(/not available to you/)).toBeInTheDocument(),
    )
    expect(within(row('/repos/other')).getByText(/GPT Mini · All projects/)).toBeInTheDocument()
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

  it('names the first allowed enabled model when no default can run', async () => {
    renderSection({
      selectedModel: SIGNED_OUT,
      selectedModelsByProject: { '/repos/mine': SIGNED_OUT },
    })

    await waitFor(() =>
      expect(
        within(row('/repos/mine')).getByText(/Claude Opus · First allowed enabled model/),
      ).toBeInTheDocument(),
    )
  })

  it('says no model is available, and why, when nothing resolves', async () => {
    renderSection({
      selectedModel: SupportedModelId(''),
      enabledModels: [],
      selectedModelsByProject: { '/repos/mine': SIGNED_OUT },
    })

    await waitFor(() =>
      expect(
        within(row('/repos/mine')).getByText(
          'No model available · No enabled model from an allowed provider',
        ),
      ).toBeInTheDocument(),
    )
    expect(within(row('/repos/mine')).queryByText(/^ ·/)).toBeNull()
  })

  it('says no model is available when the only model left is refused by the project', async () => {
    projectFiles.set('/repos/team', { providers: { google: false } })
    renderSection({
      selectedModel: SIGNED_OUT,
      enabledModels: [],
      selectedModelsByProject: { '/repos/team': SIGNED_OUT },
    })

    await waitFor(() =>
      expect(
        within(row('/repos/team')).getByText(
          'No model available · No enabled model from an allowed provider',
        ),
      ).toBeInTheDocument(),
    )
  })

  it('names the app-wide Default model a new Session keeps when no enabled model replaces it', async () => {
    renderSection({
      selectedModel: SIGNED_OUT,
      enabledModels: [],
      selectedModelsByProject: { '/repos/mine': SIGNED_OUT },
    })

    await waitFor(() =>
      expect(
        within(row('/repos/mine')).getByText(
          'google/gemini · All projects, with no enabled model to replace it',
        ),
      ).toBeInTheDocument(),
    )
  })
})

describe('Settings > Connections > Default model > All projects', () => {
  beforeEach(() => resetDefaultModelSection(apiMock))
  it('shows that no app-wide default is set instead of a blank control', () => {
    renderSection({ selectedModel: SupportedModelId(''), enabledModels: [] })

    expect(
      screen.getByRole('combobox', { name: 'Default model for all projects' }),
    ).toHaveDisplayValue('No default set')
  })
})
