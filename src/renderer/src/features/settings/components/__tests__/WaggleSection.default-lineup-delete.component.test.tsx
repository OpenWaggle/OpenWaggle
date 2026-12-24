import { LineupId } from '@shared/types/brand'
import type { Lineup, ParallelWaggleDefaultLineups } from '@shared/types/parallel-waggle'
import type { Settings } from '@shared/types/settings'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { usePreferencesStore } from '@/features/settings/state/preferences-store'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import { createLineup, ENABLED_MODELS_SETTINGS, PROVIDER_MODELS } from './WaggleSection.test-utils'

const mocks = vi.hoisted(() => ({
  listLineups: vi.fn(),
  deleteLineup: vi.fn(),
  getDefaultLineups: vi.fn(),
  usePreferences: vi.fn(),
}))

vi.mock('@/features/settings/hooks/useSettings', () => ({
  usePreferences: mocks.usePreferences,
  useProviders: () => ({ providerModels: PROVIDER_MODELS }),
}))

vi.mock('@/shared/lib/ipc', () => ({
  api: {
    listWagglePresets: vi.fn(async () => []),
    getParallelWaggleDefaults: vi.fn(async () => ({
      workspace: 'separate-worktrees',
      autoFuse: false,
      fusionModel: null,
      fusionThinkingLevel: 'medium',
    })),
    listLineups: mocks.listLineups,
    deleteLineup: mocks.deleteLineup,
    getDefaultLineups: mocks.getDefaultLineups,
  },
}))

import { WaggleSection } from '../sections/WaggleSection'

const MINE = createLineup({ id: LineupId('mine'), name: 'Mine' })
const OTHER = createLineup({ id: LineupId('other'), name: 'Other' })
const STALE_LINE = /not saved any more/u

interface HostState {
  lineups: Lineup[]
  ownId: LineupId | null
  hold: Promise<void> | null
}

/**
 * The Host as it answers after the default Lineup is deleted: the Lineup and the default are gone.
 * `hold` makes the read of the defaults that follows the delete wait, so the page can be looked at
 * while the Host's answer is on its way.
 */
function hostWith(ownId: LineupId | null) {
  const state: HostState = { lineups: [MINE, OTHER], ownId, hold: null }
  mocks.listLineups.mockImplementation(async () => [...state.lineups])
  mocks.getDefaultLineups.mockImplementation(async () => {
    await state.hold
    const answer: ParallelWaggleDefaultLineups = {
      effective: state.lineups.find((lineup) => lineup.id === state.ownId) ?? null,
      ownId: state.ownId,
      projectId: null,
    }
    return answer
  })
  mocks.deleteLineup.mockImplementation(async (id: LineupId) => {
    state.lineups = state.lineups.filter((lineup) => lineup.id !== id)
    if (state.ownId === id) state.ownId = null
  })
  return state
}

describe('The Waggle Mode page: deleting the default lineup', () => {
  beforeEach(() => {
    for (const mock of Object.values(mocks)) mock.mockReset()
    const settings: Settings = { ...ENABLED_MODELS_SETTINGS, projectPath: null }
    usePreferencesStore.setState({ ...usePreferencesStore.getInitialState(), settings })
    mocks.usePreferences.mockReturnValue({ settings })
  })

  it('never calls the default stale on its way out: the Host cleared it with the lineup', async () => {
    const host = hostWith(MINE.id)
    renderWithQueryClient(<WaggleSection />)
    await screen.findByRole('button', { name: /^Mine/u })
    await waitFor(() => expect(mocks.getDefaultLineups).toHaveBeenCalledTimes(1))
    let release: () => void = () => undefined
    host.hold = new Promise<void>((resolve) => {
      release = resolve
    })

    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }))

    // The delete is done and the defaults are being read again; the page has no notice meanwhile.
    await waitFor(() => expect(mocks.getDefaultLineups).toHaveBeenCalledTimes(2))
    expect(mocks.deleteLineup).toHaveBeenCalledWith('mine', null)
    expect(screen.queryByText(STALE_LINE)).toBeNull()

    release()
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Mine/u })).toBeNull())
    expect(screen.queryByText(STALE_LINE)).toBeNull()
  })
})
