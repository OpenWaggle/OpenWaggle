import type { Lineup, ParallelWaggleDefaults } from '@shared/types/parallel-waggle'
import type { Settings } from '@shared/types/settings'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { usePreferencesStore } from '@/features/settings/state/preferences-store'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import {
  createLineup,
  createLineupStore,
  ENABLED_MODELS_SETTINGS,
  GPT,
  OPUS,
  PROJECT_PATH,
  PROVIDER_MODELS,
  SONNET,
} from './WaggleSection.test-utils'

const {
  listLineupsMock,
  saveLineupMock,
  deleteLineupMock,
  getDefaultsMock,
  setDefaultsMock,
  usePreferencesMock,
  useProvidersMock,
} = vi.hoisted(() => ({
  listLineupsMock: vi.fn(),
  saveLineupMock: vi.fn(),
  deleteLineupMock: vi.fn(),
  getDefaultsMock: vi.fn(),
  setDefaultsMock: vi.fn(),
  usePreferencesMock: vi.fn(),
  useProvidersMock: vi.fn(),
}))

vi.mock('@/features/settings/hooks/useSettings', () => ({
  usePreferences: usePreferencesMock,
  useProviders: useProvidersMock,
}))

vi.mock('@/shared/lib/ipc', () => ({
  api: {
    listWagglePresets: vi.fn(async () => []),
    listLineups: listLineupsMock,
    getDefaultLineups: vi.fn(async () => ({ effective: null, ownId: null, projectId: null })),
    saveLineup: saveLineupMock,
    deleteLineup: deleteLineupMock,
    getParallelWaggleDefaults: getDefaultsMock,
    setParallelWaggleDefaults: setDefaultsMock,
  },
}))

import { WaggleSection } from '../sections/WaggleSection'

const INITIAL_DEFAULTS: ParallelWaggleDefaults = {
  workspace: 'separate-worktrees',
  autoFuse: false,
  fusionModel: null,
  fusionThinkingLevel: 'medium',
}

let storedDefaults: ParallelWaggleDefaults = INITIAL_DEFAULTS
const lineupStore = createLineupStore()

function renderPage(lineups: Lineup[], settings: Settings = ENABLED_MODELS_SETTINGS) {
  lineupStore.reset(lineups)
  usePreferencesStore.setState({ ...usePreferencesStore.getInitialState(), settings })
  usePreferencesMock.mockReturnValue({ settings })
  return renderWithQueryClient(<WaggleSection />)
}

async function openLineup(name = 'Frontier duo') {
  const input = await screen.findByRole('textbox', { name: 'Lineup name' })
  expect(input).toHaveValue(name)
  return input
}

const lastSavedLineup = () => saveLineupMock.mock.lastCall?.[0]

function optionNames(select: HTMLElement) {
  return within(select)
    .getAllByRole('option')
    .map((option) => option.textContent)
}

describe('The Waggle Mode page: Parallel Waggle', () => {
  beforeEach(() => {
    for (const mock of [
      listLineupsMock,
      saveLineupMock,
      deleteLineupMock,
      getDefaultsMock,
      setDefaultsMock,
      usePreferencesMock,
      useProvidersMock,
    ]) {
      mock.mockReset()
    }
    storedDefaults = INITIAL_DEFAULTS
    useProvidersMock.mockReturnValue({ providerModels: PROVIDER_MODELS })
    listLineupsMock.mockImplementation(lineupStore.list)
    saveLineupMock.mockImplementation(lineupStore.save)
    deleteLineupMock.mockImplementation(lineupStore.remove)
    getDefaultsMock.mockImplementation(async () => storedDefaults)
    setDefaultsMock.mockImplementation(async (defaults: ParallelWaggleDefaults) => {
      storedDefaults = defaults
      return defaults
    })
  })

  describe('lineups', () => {
    it('shows each lineup as a card with its models and attempts, and a New lineup card', async () => {
      renderPage([createLineup()])

      const card = await screen.findByRole('button', { name: /frontier duo/i })
      expect(within(card).getByText('Claude Sonnet 4.5, GPT-5 ×2')).toBeInTheDocument()
      expect(within(card).getByText('3 attempts')).toBeInTheDocument()
      expect(card).toHaveAttribute('aria-pressed', 'true')
      expect(screen.getByRole('button', { name: 'New lineup' })).toBeEnabled()
    })

    it('shows only the New lineup card when there are no lineups, and starts one from it', async () => {
      renderPage([])
      expect(await screen.findByRole('button', { name: 'New lineup' })).toBeEnabled()
      expect(screen.queryByText(/no lineups yet/i)).toBeNull()

      fireEvent.click(screen.getByRole('button', { name: 'New lineup' }))

      // A lineup holds a model: it starts with the Session's own.
      await waitFor(() => expect(saveLineupMock).toHaveBeenCalledTimes(1))
      expect(saveLineupMock).toHaveBeenCalledWith(
        { name: 'New lineup', models: [{ model: SONNET, thinkingLevel: 'medium', attempts: 1 }] },
        PROJECT_PATH,
      )
      expect(await screen.findByRole('textbox', { name: 'Lineup name' })).toHaveValue('New lineup')
      expect(screen.getByText(/1 attempt per message/)).toHaveTextContent('Needs at least 2')
    })

    it('renames a lineup as it is typed, with no Save button', async () => {
      renderPage([createLineup()])
      const name = await openLineup()

      fireEvent.change(name, { target: { value: 'Duo' } })

      expect(screen.getByRole('button', { name: /^duo/i })).toBeInTheDocument()
      await waitFor(() => expect(saveLineupMock).toHaveBeenCalledTimes(1))
      expect(lastSavedLineup()).toMatchObject({ id: 'lineup-1', name: 'Duo' })
      expect(screen.queryByRole('button', { name: /save/i })).toBeNull()
    })

    it('sets thinking and attempts per model, and bounds attempts from 1 to 4', async () => {
      renderPage([createLineup()])
      await openLineup()

      const thinking = screen.getByRole('combobox', { name: 'Thinking for GPT-5' })
      expect(optionNames(thinking)).toEqual(['Low', 'Medium', 'High'])
      fireEvent.change(thinking, { target: { value: 'high' } })
      await waitFor(() => expect(saveLineupMock).toHaveBeenCalledTimes(1))
      expect(lastSavedLineup().models[1]).toMatchObject({ model: GPT, thinkingLevel: 'high' })

      const attempts = screen.getByRole('spinbutton', { name: 'Attempts for GPT-5' })
      expect(attempts).toHaveAttribute('aria-valuemin', '1')
      expect(attempts).toHaveAttribute('aria-valuemax', '4')
      fireEvent.change(attempts, { target: { value: '9' } })
      fireEvent.blur(attempts)
      await waitFor(() => expect(saveLineupMock).toHaveBeenCalledTimes(2))
      expect(lastSavedLineup().models[1].attempts).toBe(4)
      expect(screen.getByRole('button', { name: 'Increase Attempts for GPT-5' })).toBeDisabled()
      expect(screen.getByText('5 attempts per message')).toBeInTheDocument()

      expect(
        screen.getByRole('button', { name: 'Decrease Attempts for Claude Sonnet 4.5' }),
      ).toBeDisabled()
    })

    it('adds a model from the select, with no Auto, no model already in the lineup', async () => {
      renderPage([createLineup()])
      await openLineup()

      const add = screen.getByRole('combobox', { name: 'Add a model' })
      expect(optionNames(add)).toEqual(['Add a model…', 'Claude Opus 4'])
      fireEvent.change(add, { target: { value: OPUS } })

      await waitFor(() => expect(saveLineupMock).toHaveBeenCalledTimes(1))
      expect(lastSavedLineup().models).toHaveLength(3)
      expect(lastSavedLineup().models[2]).toEqual({
        model: OPUS,
        thinkingLevel: 'medium',
        attempts: 1,
      })
      expect(screen.getByText('4 attempts per message')).toBeInTheDocument()
      expect(screen.getByRole('combobox', { name: 'Add a model' })).toBeDisabled()
    })

    it('leaves out models of a provider the project restricts', async () => {
      renderPage(
        [createLineup({ models: [{ model: SONNET, thinkingLevel: 'low', attempts: 1 }] })],
        {
          ...ENABLED_MODELS_SETTINGS,
          providerRestrictions: { openai: false },
        },
      )
      await openLineup()

      expect(optionNames(screen.getByRole('combobox', { name: 'Add a model' }))).toEqual([
        'Add a model…',
        'Claude Opus 4',
      ])
    })

    it('removes a model, but never the last one', async () => {
      renderPage([createLineup()])
      await openLineup()

      fireEvent.click(screen.getByRole('button', { name: 'Remove GPT-5' }))

      await waitFor(() => expect(saveLineupMock).toHaveBeenCalledTimes(1))
      expect(lastSavedLineup().models.map((entry: { model: string }) => entry.model)).toEqual([
        SONNET,
      ])
      expect(screen.getByRole('button', { name: 'Remove Claude Sonnet 4.5' })).toBeDisabled()
    })

    it('duplicates and deletes a lineup', async () => {
      renderPage([createLineup()])
      await openLineup()

      fireEvent.click(screen.getByRole('button', { name: 'Duplicate' }))
      await waitFor(() => expect(saveLineupMock).toHaveBeenCalledTimes(1))
      expect(lastSavedLineup()).toEqual({
        name: 'Frontier duo copy',
        models: createLineup().models,
      })
      expect(await screen.findByDisplayValue('Frontier duo copy')).toBeInTheDocument()

      fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
      await waitFor(() => expect(deleteLineupMock).toHaveBeenCalledWith('created-1', PROJECT_PATH))
      expect(await screen.findByDisplayValue('Frontier duo')).toBeInTheDocument()
    })

    it('shows an alert when lineups fail to load or a save fails', async () => {
      listLineupsMock.mockRejectedValue(new Error('Lineups are unavailable'))
      renderPage([])
      expect(await screen.findByRole('alert')).toHaveTextContent('Lineups are unavailable')
    })
  })

  describe('running and fusing', () => {
    it('starts as separate worktrees with Fuse automatically off and no Fusion model', async () => {
      renderPage([])

      const worktrees = await screen.findByRole('radio', { name: 'Separate worktrees' })
      expect(worktrees).toHaveAttribute('aria-checked', 'true')
      expect(screen.getByRole('radio', { name: 'Shared folder' })).toHaveAttribute(
        'aria-checked',
        'false',
      )
      await waitFor(() =>
        expect(screen.getByRole('switch', { name: 'Fuse automatically' })).toBeEnabled(),
      )
      expect(screen.getByRole('switch', { name: 'Fuse automatically' })).toHaveAttribute(
        'aria-checked',
        'false',
      )
      expect(screen.queryByRole('combobox', { name: 'Fusion model' })).toBeNull()
    })

    it('saves where attempts run as it changes', async () => {
      renderPage([])
      await waitFor(() =>
        expect(screen.getByRole('switch', { name: 'Fuse automatically' })).toBeEnabled(),
      )

      fireEvent.click(screen.getByRole('radio', { name: 'Shared folder' }))

      await waitFor(() =>
        expect(setDefaultsMock).toHaveBeenCalledWith({
          ...INITIAL_DEFAULTS,
          workspace: 'shared-folder',
        }),
      )
      expect(await screen.findByText(/every attempt edits the same folder/i)).toBeInTheDocument()
    })

    it('shows the Fusion model select only while automatic fusion is on, with a model set', async () => {
      renderPage([])
      const fuse = await screen.findByRole('switch', { name: 'Fuse automatically' })
      await waitFor(() => expect(fuse).toBeEnabled())

      fireEvent.click(fuse)

      await waitFor(() =>
        expect(setDefaultsMock).toHaveBeenCalledWith({
          ...INITIAL_DEFAULTS,
          autoFuse: true,
          fusionModel: SONNET,
        }),
      )
      const select = await screen.findByRole('combobox', { name: 'Fusion model' })
      expect(select).toHaveValue(SONNET)
      // Auto picks a model per request, so it cannot read the attempts.
      expect(optionNames(select)).toEqual(['Claude Sonnet 4.5', 'Claude Opus 4', 'GPT-5'])

      fireEvent.change(select, { target: { value: GPT } })
      await waitFor(() =>
        expect(setDefaultsMock).toHaveBeenLastCalledWith({
          ...INITIAL_DEFAULTS,
          autoFuse: true,
          fusionModel: GPT,
        }),
      )

      fireEvent.click(screen.getByRole('switch', { name: 'Fuse automatically' }))
      await waitFor(() =>
        expect(screen.queryByRole('combobox', { name: 'Fusion model' })).toBeNull(),
      )
      expect(setDefaultsMock).toHaveBeenLastCalledWith({
        ...INITIAL_DEFAULTS,
        autoFuse: false,
        fusionModel: GPT,
      })
    })

    it('keeps the stored Fusion model in the select when the picker no longer offers it', async () => {
      storedDefaults = { ...INITIAL_DEFAULTS, autoFuse: true, fusionModel: GPT }
      renderPage([], { ...ENABLED_MODELS_SETTINGS, providerRestrictions: { openai: false } })

      const select = await screen.findByRole('combobox', { name: 'Fusion model' })

      expect(select).toHaveValue(GPT)
      expect(within(select).getByRole('group', { name: 'Not available here' })).toBeInTheDocument()
    })

    it('puts the old values back and says so when the Host refuses a change', async () => {
      renderPage([])
      const toggle = await screen.findByRole('switch', { name: 'Fuse automatically' })
      await waitFor(() => expect(toggle).toBeEnabled())
      setDefaultsMock.mockRejectedValueOnce(new Error('Automatic Fusion needs a Fusion model.'))

      fireEvent.click(toggle)

      expect(await screen.findByRole('alert')).toHaveTextContent(
        'Automatic Fusion needs a Fusion model.',
      )
      expect(screen.getByRole('switch', { name: 'Fuse automatically' })).toHaveAttribute(
        'aria-checked',
        'false',
      )
    })
  })
})
