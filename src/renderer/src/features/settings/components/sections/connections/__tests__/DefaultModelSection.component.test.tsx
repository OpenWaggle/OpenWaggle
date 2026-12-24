import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { usePreferencesStore } from '@/features/settings/state'
import {
  MINI,
  OPUS,
  projectFiles,
  renderSection,
  resetDefaultModelSection,
  row,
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

describe('Settings > Connections > Default model', () => {
  beforeEach(() => resetDefaultModelSection(apiMock))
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

  it('asks before Remove clears a shared default, naming the file everyone shares', async () => {
    projectFiles.set('/repos/team', { sharedDefaultModel: OPUS })
    renderSection({ recentProjects: ['/repos/team'] })
    await waitFor(() =>
      expect(screen.getByRole('combobox', { name: 'Shared default for /repos/team' })).toHaveValue(
        OPUS,
      ),
    )

    fireEvent.click(screen.getByRole('button', { name: 'Remove default models for /repos/team' }))

    expect(screen.getByRole('alert')).toHaveTextContent(
      "Remove the shared default from this project's .openwaggle/settings.json? It changes the default for everyone who uses that file.",
    )
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('button', { name: 'Remove shared default' })).toBeNull()
    expect(
      screen.getByRole('button', { name: 'Remove default models for /repos/team' }),
    ).toHaveFocus()
    expect(apiMock.setProjectPreferences).not.toHaveBeenCalled()
  })

  it('clears only the shared default of a project with no personal one', async () => {
    projectFiles.set('/repos/team', { sharedDefaultModel: OPUS })
    renderSection({ recentProjects: ['/repos/team'] })

    fireEvent.click(
      await screen.findByRole('button', { name: 'Remove default models for /repos/team' }),
    )
    fireEvent.click(screen.getByRole('button', { name: 'Remove shared default' }))

    await waitFor(() =>
      expect(apiMock.setProjectPreferences).toHaveBeenCalledWith('/repos/team', {
        sharedDefaultModel: null,
      }),
    )
    // The removed row took the focused button with it; focus lands on the section.
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Default model' })).toHaveFocus(),
    )
  })

  it('keeps focus on the confirmation when the removal fails', async () => {
    projectFiles.set('/repos/team', { sharedDefaultModel: OPUS })
    apiMock.setProjectPreferences.mockRejectedValueOnce(new Error('settings.json is malformed'))
    renderSection({ recentProjects: ['/repos/team'] })

    fireEvent.click(
      await screen.findByRole('button', { name: 'Remove default models for /repos/team' }),
    )
    const confirm = screen.getByRole('button', { name: 'Remove shared default' })
    // A pointer press focuses the button it clicks; fireEvent does not.
    confirm.focus()
    fireEvent.click(confirm)

    await waitFor(() => expect(apiMock.setProjectPreferences).toHaveBeenCalled())
    await waitFor(() => expect(confirm).toHaveFocus())
    expect(screen.getByRole('heading', { name: 'Default model' })).not.toHaveFocus()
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
    fireEvent.click(screen.getByRole('button', { name: 'Remove shared default' }))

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
    fireEvent.click(screen.getByRole('button', { name: 'Remove shared default' }))

    await waitFor(() =>
      expect(apiMock.setProjectPreferences).toHaveBeenCalledWith('/repos/team', {
        personalDefaultModel: null,
        sharedDefaultModel: null,
      }),
    )
  })
})
