import { LineupId } from '@shared/types/brand'
import type { Lineup, ParallelWaggleDefaultLineups } from '@shared/types/parallel-waggle'
import type { Settings } from '@shared/types/settings'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { usePreferencesStore } from '@/features/settings/state/preferences-store'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import {
  createLineup,
  ENABLED_MODELS_SETTINGS,
  PROJECT_PATH,
  PROVIDER_MODELS,
} from './WaggleSection.test-utils'

const { listLineupsMock, getDefaultLineupsMock, setDefaultLineupMock, usePreferencesMock } =
  vi.hoisted(() => ({
    listLineupsMock: vi.fn(),
    getDefaultLineupsMock: vi.fn(),
    setDefaultLineupMock: vi.fn(),
    usePreferencesMock: vi.fn(),
  }))

vi.mock('@/features/settings/hooks/useSettings', () => ({
  usePreferences: usePreferencesMock,
  useProviders: () => ({ providerModels: PROVIDER_MODELS }),
}))

vi.mock('@/shared/lib/ipc', () => ({
  api: {
    listWagglePresets: vi.fn(async () => []),
    listLineups: listLineupsMock,
    getParallelWaggleDefaults: vi.fn(async () => ({
      workspace: 'separate-worktrees',
      autoFuse: false,
      fusionModel: null,
      fusionThinkingLevel: 'medium',
    })),
    getDefaultLineups: getDefaultLineupsMock,
    setDefaultLineup: setDefaultLineupMock,
  },
}))

import { WaggleSection } from '../sections/WaggleSection'

const MINE = createLineup({ id: LineupId('mine'), name: 'Mine' })
const OTHER = createLineup({ id: LineupId('other'), name: 'Other' })
const TEAM = createLineup({ id: LineupId('team'), name: 'Team' })

/** What the Host has chosen, for the two scopes; the fake answers as the Host does. */
const chosen: { ownId: LineupId | null; projectId: LineupId | null } = {
  ownId: null,
  projectId: null,
}

function renderPage(input: { readonly projectOpen: boolean; readonly projectOnly?: Lineup[] }) {
  const own = [MINE, OTHER]
  const project = input.projectOnly ?? []
  listLineupsMock.mockImplementation(async (path: string | null) =>
    path ? [...own, ...project] : own,
  )
  getDefaultLineupsMock.mockImplementation(async (path: string | null) => {
    const all = path ? [...own, ...project] : own
    const effectiveId = (path ? chosen.projectId : null) ?? chosen.ownId
    const answer: ParallelWaggleDefaultLineups = {
      effective: all.find((lineup) => lineup.id === effectiveId) ?? null,
      ownId: chosen.ownId,
      projectId: path ? chosen.projectId : null,
    }
    return answer
  })
  setDefaultLineupMock.mockImplementation(async (id: LineupId | null, path: string | null) => {
    if (path) chosen.projectId = id
    else chosen.ownId = id
  })
  const settings: Settings = {
    ...ENABLED_MODELS_SETTINGS,
    projectPath: input.projectOpen ? PROJECT_PATH : null,
  }
  usePreferencesStore.setState({ ...usePreferencesStore.getInitialState(), settings })
  usePreferencesMock.mockReturnValue({ settings })
  return renderWithQueryClient(<WaggleSection />)
}

const card = (name: string) => screen.findByRole('button', { name: new RegExp(`^${name}`, 'u') })

describe('The Waggle Mode page: the default lineup', () => {
  beforeEach(() => {
    for (const mock of [
      listLineupsMock,
      getDefaultLineupsMock,
      setDefaultLineupMock,
      usePreferencesMock,
    ]) {
      mock.mockReset()
    }
    chosen.ownId = null
    chosen.projectId = null
  })

  describe('with no project open', () => {
    it('marks the selected lineup as the default with one button, and clears it with the same one', async () => {
      renderPage({ projectOpen: false })
      const mine = await card('Mine')
      expect(within(mine).queryByText('Default')).not.toBeInTheDocument()

      fireEvent.click(await screen.findByRole('button', { name: 'Make default' }))

      await waitFor(() => expect(within(mine).getByText('Default')).toBeInTheDocument())
      expect(setDefaultLineupMock).toHaveBeenCalledWith('mine', null)
      const marked = screen.getByRole('button', { name: 'Default' })
      expect(marked).toHaveAttribute('aria-pressed', 'true')

      fireEvent.click(marked)

      await waitFor(() => expect(within(mine).queryByText('Default')).not.toBeInTheDocument())
      expect(setDefaultLineupMock).toHaveBeenLastCalledWith(null, null)
    })

    it('tags only the lineup that is the default, and follows the selection', async () => {
      chosen.ownId = OTHER.id
      renderPage({ projectOpen: false })

      expect(within(await card('Other')).getByText('Default')).toBeInTheDocument()
      expect(within(await card('Mine')).queryByText('Default')).not.toBeInTheDocument()
      expect(await screen.findByRole('button', { name: 'Make default' })).toHaveAttribute(
        'aria-pressed',
        'false',
      )

      fireEvent.click(await card('Other'))

      expect(await screen.findByRole('button', { name: 'Default' })).toHaveAttribute(
        'aria-pressed',
        'true',
      )
    })

    it('says so calmly when the Host cannot save the choice, and leaves the tag alone', async () => {
      renderPage({ projectOpen: false })
      setDefaultLineupMock.mockRejectedValue(new Error('Choose a saved Lineup for the default.'))

      fireEvent.click(await screen.findByRole('button', { name: 'Make default' }))

      expect(await screen.findByRole('alert')).toHaveTextContent(
        'Choose a saved Lineup for the default.',
      )
      expect(within(await card('Mine')).queryByText('Default')).not.toBeInTheDocument()
    })
  })

  describe('with a project open', () => {
    it('offers the person’s own default and the project’s in a menu', async () => {
      renderPage({ projectOpen: true })

      fireEvent.click(await screen.findByRole('button', { name: 'Make default' }))

      const menu = await screen.findByRole('menu', { name: 'Default lineup' })
      expect(within(menu).getByRole('menuitemcheckbox', { name: /My default/u })).toBeEnabled()
      expect(
        within(menu).getByRole('menuitemcheckbox', { name: /Default for openwaggle-project/u }),
      ).toBeEnabled()
    })

    it("saves the project's choice in the project, and tags the lineup as the project default", async () => {
      renderPage({ projectOpen: true })
      fireEvent.click(await screen.findByRole('button', { name: 'Make default' }))

      fireEvent.click(await screen.findByRole('menuitemcheckbox', { name: /Default for/u }))

      await waitFor(() =>
        expect(
          within(screen.getByRole('button', { name: /^Mine/u })).getByText('Project default'),
        ).toBeInTheDocument(),
      )
      expect(setDefaultLineupMock).toHaveBeenCalledWith('mine', PROJECT_PATH)
    })

    it('names the person’s own default as theirs while the project has one of its own', async () => {
      chosen.ownId = MINE.id
      chosen.projectId = OTHER.id
      renderPage({ projectOpen: true })

      expect(within(await card('Mine')).getByText('Your default')).toBeInTheDocument()
      expect(within(await card('Other')).getByText('Project default')).toBeInTheDocument()
    })

    it('calls the person’s own default just "Default" while the project has none', async () => {
      chosen.ownId = MINE.id
      renderPage({ projectOpen: true })

      expect(within(await card('Mine')).getByText('Default')).toBeInTheDocument()
    })

    it('clears the project’s default and hands the project back to the person’s', async () => {
      chosen.ownId = MINE.id
      chosen.projectId = OTHER.id
      renderPage({ projectOpen: true })
      fireEvent.click(await card('Other'))
      fireEvent.click(await screen.findByRole('button', { name: 'Default' }))

      const projectItem = await screen.findByRole('menuitemcheckbox', { name: /Default for/u })
      expect(projectItem).toHaveAttribute('aria-checked', 'true')
      fireEvent.click(projectItem)

      await waitFor(() => expect(setDefaultLineupMock).toHaveBeenCalledWith(null, PROJECT_PATH))
      await waitFor(() =>
        expect(
          within(screen.getByRole('button', { name: /^Mine/u })).getByText('Default'),
        ).toBeInTheDocument(),
      )
    })

    it('does not offer a lineup that lives only in the project as the person’s own default', async () => {
      renderPage({ projectOpen: true, projectOnly: [TEAM] })
      fireEvent.click(await card('Team'))
      fireEvent.click(await screen.findByRole('button', { name: 'Make default' }))

      const menu = await screen.findByRole('menu', { name: 'Default lineup' })
      const own = within(menu).getByRole('menuitemcheckbox', { name: /My default/u })
      expect(own).toBeDisabled()
      expect(own).toHaveTextContent('This lineup is saved in this project only.')
      expect(within(menu).getByRole('menuitemcheckbox', { name: /Default for/u })).toBeEnabled()
    })
  })
})
