import { WagglePresetId } from '@shared/types/brand'
import { WAGGLE_INHERIT_MODEL } from '@shared/types/waggle'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { usePreferencesStore } from '@/features/settings/state/preferences-store'
import { electronInvokeError, HOST_STOPPING_SENTENCE } from '@/test-utils/electron-invoke-error'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import {
  createPreset,
  createPresetStore,
  ENABLED_MODELS_SETTINGS,
  OPUS,
  PROJECT_PATH,
  PROVIDER_MODELS,
} from './WaggleSection.test-utils'

const {
  listWagglePresetsMock,
  saveWagglePresetMock,
  deleteWagglePresetMock,
  usePreferencesMock,
  useProvidersMock,
} = vi.hoisted(() => ({
  listWagglePresetsMock: vi.fn(),
  saveWagglePresetMock: vi.fn(),
  deleteWagglePresetMock: vi.fn(),
  usePreferencesMock: vi.fn(),
  useProvidersMock: vi.fn(),
}))

vi.mock('@/features/settings/hooks/useSettings', () => ({
  usePreferences: usePreferencesMock,
  useProviders: useProvidersMock,
}))

vi.mock('@/shared/lib/ipc', () => ({
  api: {
    listWagglePresets: listWagglePresetsMock,
    saveWagglePreset: saveWagglePresetMock,
    deleteWagglePreset: deleteWagglePresetMock,
    listLineups: vi.fn(async () => []),
    getDefaultLineups: vi.fn(async () => ({ effective: null, ownId: null, projectId: null })),
    getParallelWaggleDefaults: vi.fn(async () => ({
      workspace: 'separate-worktrees',
      autoFuse: false,
      fusionModel: null,
      fusionThinkingLevel: 'medium',
    })),
  },
}))

import { WaggleSection } from '../sections/WaggleSection'

const BUILT_IN = createPreset({
  id: WagglePresetId('built-in-1'),
  name: 'Code Review',
  description: 'An architect reviews the structure.',
  isBuiltIn: true,
})
const CUSTOM = createPreset()

const presets = createPresetStore()

async function renderPage(pairs = [BUILT_IN, CUSTOM]) {
  presets.reset(pairs)
  const rendered = renderWithQueryClient(<WaggleSection />)
  await screen.findByRole('button', { name: /code review/i })
  return rendered
}

/** Opens the custom pair's editor. */
async function openCustomPair() {
  fireEvent.click(await screen.findByRole('button', { name: /review pair/i }))
  await screen.findByDisplayValue('Review Pair')
}

function lastSaved() {
  return saveWagglePresetMock.mock.lastCall?.[0]
}

describe('The Waggle Mode page: Sequential Waggle', () => {
  beforeEach(() => {
    for (const mock of [
      listWagglePresetsMock,
      saveWagglePresetMock,
      deleteWagglePresetMock,
      usePreferencesMock,
      useProvidersMock,
    ]) {
      mock.mockReset()
    }
    usePreferencesStore.setState({
      ...usePreferencesStore.getInitialState(),
      settings: ENABLED_MODELS_SETTINGS,
    })
    usePreferencesMock.mockReturnValue({ settings: ENABLED_MODELS_SETTINGS })
    useProvidersMock.mockReturnValue({ providerModels: PROVIDER_MODELS })
    listWagglePresetsMock.mockImplementation(presets.list)
    deleteWagglePresetMock.mockImplementation(presets.remove)
    saveWagglePresetMock.mockImplementation(presets.save)
  })

  it('lays the pairs out as cards, built-in ones labelled, with a New pair card', async () => {
    await renderPage()

    const builtIn = screen.getByRole('button', { name: /code review/i })
    expect(within(builtIn).getByText('Built-in')).toBeInTheDocument()
    expect(within(builtIn).getByText('Up to 8 turns, stops on agreement')).toBeInTheDocument()
    const custom = screen.getByRole('button', { name: /review pair/i })
    expect(within(custom).queryByText('Built-in')).toBeNull()
    expect(within(custom).getByText('Reviewer')).toBeInTheDocument()
    expect(within(custom).getByText('then')).toBeInTheDocument()
    expect(within(custom).getByText('Implementer')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'New pair' })).toBeInTheDocument()
    expect(builtIn).toHaveAttribute('aria-pressed', 'true')
  })

  it('shows a built-in pair read-only, with the way to make it yours', async () => {
    await renderPage()

    expect(screen.getByRole('textbox', { name: 'Pair name' })).toBeDisabled()
    expect(screen.getByRole('textbox', { name: 'Description' })).toBeDisabled()
    expect(screen.getByText(/built-in pairs ship with openwaggle/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Duplicate to edit' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull()
    expect(screen.getAllByRole('textbox', { name: 'Name' })[0]).toBeDisabled()
    expect(screen.getByRole('switch', { name: 'Stop early on agreement' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Agent A color: amber' })).toBeDisabled()

    fireEvent.change(screen.getByRole('textbox', { name: 'Pair name' }), {
      target: { value: 'Hacked' },
    })
    await new Promise((resolve) => setTimeout(resolve, 600))
    expect(saveWagglePresetMock).not.toHaveBeenCalled()
  })

  it('duplicates a built-in pair into an editable custom one', async () => {
    await renderPage()

    fireEvent.click(screen.getByRole('button', { name: 'Duplicate to edit' }))

    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Pair name' })).toBeEnabled())
    expect(saveWagglePresetMock).toHaveBeenCalledWith(
      expect.objectContaining({
        id: '',
        name: 'Code Review copy',
        isBuiltIn: false,
        description: BUILT_IN.description,
      }),
      PROJECT_PATH,
    )
    expect(screen.getByRole('textbox', { name: 'Pair name' })).toHaveValue('Code Review copy')
    expect(screen.queryByRole('button', { name: 'Duplicate to edit' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Delete' })).toBeInTheDocument()
  })

  it('duplicates a custom pair with the Duplicate button', async () => {
    await renderPage()
    await openCustomPair()

    fireEvent.click(screen.getByRole('button', { name: 'Duplicate' }))

    await waitFor(() => expect(saveWagglePresetMock).toHaveBeenCalledTimes(1))
    expect(lastSaved()).toMatchObject({ id: '', name: 'Review Pair copy', isBuiltIn: false })
  })

  it('creates a pair from the New pair card', async () => {
    await renderPage()

    fireEvent.click(screen.getByRole('button', { name: 'New pair' }))

    await waitFor(() => expect(saveWagglePresetMock).toHaveBeenCalledTimes(1))
    expect(lastSaved()).toMatchObject({
      id: '',
      name: 'New pair',
      isBuiltIn: false,
      config: { stop: { stopEarlyOnAgreement: true, maxTurns: 8 } },
    })
  })

  it('saves a title edit as it is made, once typing pauses, with no Save button', async () => {
    await renderPage()
    await openCustomPair()
    expect(screen.queryByRole('button', { name: /save/i })).toBeNull()

    const title = screen.getByRole('textbox', { name: 'Pair name' })
    fireEvent.change(title, { target: { value: 'Review Pair 2' } })
    fireEvent.change(title, { target: { value: 'Review Pair 20' } })

    // The card shows the new name at once; the save follows the pause.
    expect(screen.getByRole('button', { name: /review pair 20/i })).toBeInTheDocument()
    await waitFor(() => expect(saveWagglePresetMock).toHaveBeenCalledTimes(1))
    expect(lastSaved()).toMatchObject({ id: CUSTOM.id, name: 'Review Pair 20' })
  })

  it('saves an agent edit and a color change in the pair', async () => {
    await renderPage()
    await openCustomPair()

    fireEvent.change(screen.getByDisplayValue('Finds regressions before they land.'), {
      target: { value: 'Looks for races.' },
    })
    await waitFor(() => expect(saveWagglePresetMock).toHaveBeenCalledTimes(1))
    expect(lastSaved().config.agents[0]).toMatchObject({
      label: 'Reviewer',
      roleDescription: 'Looks for races.',
    })

    fireEvent.click(screen.getByRole('button', { name: 'Agent B color: violet' }))
    await waitFor(() => expect(saveWagglePresetMock).toHaveBeenCalledTimes(2))
    expect(lastSaved().config.agents[1].color).toBe('violet')
    expect(screen.getByRole('button', { name: 'Agent B color: violet' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
  })

  it('does not save a blank name, and keeps the stored one', async () => {
    await renderPage()
    await openCustomPair()

    fireEvent.change(screen.getByRole('textbox', { name: 'Pair name' }), {
      target: { value: '  ' },
    })
    await new Promise((resolve) => setTimeout(resolve, 600))

    expect(saveWagglePresetMock).not.toHaveBeenCalled()
  })

  it('saves what is waiting when the page is left', async () => {
    const { unmount } = await renderPage()
    await openCustomPair()
    fireEvent.change(screen.getByRole('textbox', { name: 'Pair name' }), {
      target: { value: 'Quick edit' },
    })

    unmount()

    await waitFor(() => expect(saveWagglePresetMock).toHaveBeenCalledTimes(1))
    expect(lastSaved()).toMatchObject({ id: CUSTOM.id, name: 'Quick edit' })
  })

  it('bounds Max turns from 2 to 20 and saves each step', async () => {
    await renderPage()
    await openCustomPair()

    const input = screen.getByRole('spinbutton', { name: 'Max turns' })
    expect(input).toHaveAttribute('aria-valuemin', '2')
    expect(input).toHaveAttribute('aria-valuemax', '20')
    expect(screen.queryByRole('slider')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Increase Max turns' }))
    await waitFor(() => expect(saveWagglePresetMock).toHaveBeenCalledTimes(1))
    expect(lastSaved().config.stop.maxTurns).toBe(9)

    fireEvent.change(input, { target: { value: '99' } })
    fireEvent.blur(input)
    await waitFor(() => expect(saveWagglePresetMock).toHaveBeenCalledTimes(2))
    expect(lastSaved().config.stop.maxTurns).toBe(20)
    expect(screen.getByRole('button', { name: 'Increase Max turns' })).toBeDisabled()

    fireEvent.change(input, { target: { value: '1' } })
    fireEvent.blur(input)
    await waitFor(() => expect(saveWagglePresetMock).toHaveBeenCalledTimes(3))
    expect(lastSaved().config.stop.maxTurns).toBe(2)
    expect(screen.getByRole('button', { name: 'Decrease Max turns' })).toBeDisabled()
  })

  it('draws one cell per turn, and a sentence that follows the stop rule', async () => {
    await renderPage()
    await openCustomPair()

    const strip = screen.getByRole('list', { name: 'Turns' })
    expect(within(strip).getAllByRole('listitem')).toHaveLength(8)
    expect(
      screen.getByText(
        'Reviewer and Implementer take turns for up to 8 replies, and stop as soon as both agree.',
      ),
    ).toBeInTheDocument()

    const toggle = screen.getByRole('switch', { name: 'Stop early on agreement' })
    expect(toggle).toHaveAttribute('aria-checked', 'true')
    fireEvent.click(toggle)

    await waitFor(() => expect(saveWagglePresetMock).toHaveBeenCalledTimes(1))
    expect(lastSaved().config.stop).toEqual({ stopEarlyOnAgreement: false, maxTurns: 8 })
    expect(
      screen.getByText('Reviewer and Implementer take turns for 8 replies.'),
    ).toBeInTheDocument()
    expect(screen.getByRole('switch', { name: 'Stop early on agreement' })).toHaveAttribute(
      'aria-checked',
      'false',
    )
  })

  it('lets an agent use the Session model, or a specific one', async () => {
    await renderPage()
    await openCustomPair()

    // Agent B runs on Claude Opus 4; choosing "Session model" makes it inherit.
    fireEvent.click(screen.getByRole('button', { name: 'Claude Opus 4' }))
    fireEvent.click(await screen.findByRole('option', { name: 'Session model' }))
    await waitFor(() => expect(saveWagglePresetMock).toHaveBeenCalledTimes(1))
    expect(lastSaved().config.agents[1].model).toBe(WAGGLE_INHERIT_MODEL)
    expect(screen.getByRole('button', { name: 'Session model' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Session model' }))
    fireEvent.click(await screen.findByRole('option', { name: 'Claude Opus 4' }))
    await waitFor(() => expect(saveWagglePresetMock).toHaveBeenCalledTimes(2))
    expect(lastSaved().config.agents[1].model).toBe(OPUS)
  })

  it('deletes the selected custom pair and falls back to the first pair', async () => {
    await renderPage()
    await openCustomPair()

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))

    await waitFor(() =>
      expect(deleteWagglePresetMock).toHaveBeenCalledWith(CUSTOM.id, PROJECT_PATH),
    )
    await waitFor(() => expect(screen.queryByRole('button', { name: /review pair/i })).toBeNull())
    expect(screen.getByRole('textbox', { name: 'Pair name' })).toHaveValue('Code Review')
  })

  it('does not write an edit back after its pair was deleted', async () => {
    await renderPage()
    await openCustomPair()
    fireEvent.change(screen.getByRole('textbox', { name: 'Pair name' }), {
      target: { value: 'Doomed' },
    })

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(deleteWagglePresetMock).toHaveBeenCalled())
    await new Promise((resolve) => setTimeout(resolve, 600))

    expect(saveWagglePresetMock).not.toHaveBeenCalled()
  })

  it('shows an alert when pairs fail to load or a save fails', async () => {
    listWagglePresetsMock.mockRejectedValue(new Error('Failed to load presets'))
    renderWithQueryClient(<WaggleSection />)
    expect(await screen.findByRole('alert')).toHaveTextContent('Failed to load presets')
  })

  it('shows only the Host sentence when the Host refuses a save', async () => {
    saveWagglePresetMock.mockRejectedValue(electronInvokeError('waggle-presets:save'))
    await renderPage()
    await openCustomPair()

    fireEvent.click(screen.getByRole('button', { name: 'Increase Max turns' }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(HOST_STOPPING_SENTENCE)
    expect(alert).not.toHaveTextContent('Error invoking remote method')
  })
})
