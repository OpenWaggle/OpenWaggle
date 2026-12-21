import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '@/shared/lib/ipc'
import { useComposerStore } from '../../state/composer-store'
import {
  addModel,
  lineup,
  OPUS,
  pair,
  patchJsdomForComposer,
  PARALLEL_DEFAULTS,
  pressDockButton,
  resetComposerWaggleStores,
  SOL,
  startParallel,
  waggleDock,
} from './composer-waggle.test-support'

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    getSettings: vi.fn().mockResolvedValue({}),
    updateSettings: vi.fn().mockResolvedValue({ ok: true }),
    getProviderModels: vi.fn().mockResolvedValue([]),
    getDefaultThinkingLevel: vi.fn().mockResolvedValue('medium'),
    getVoiceModelStatus: vi.fn().mockResolvedValue({ state: 'idle' }),
    listExtensionContributions: vi.fn().mockResolvedValue({ projectPaths: [], entries: [] }),
    listWagglePresets: vi.fn(),
    saveWagglePreset: vi.fn(),
    listLineups: vi.fn(),
    saveLineup: vi.fn(),
    getParallelWaggleDefaults: vi.fn(),
    createParallelWaggleGroup: vi.fn(),
  }),
}))

let restoreJsdom: () => void

beforeAll(() => {
  restoreJsdom = patchJsdomForComposer()
})

afterAll(() => {
  restoreJsdom()
})

beforeEach(() => {
  vi.clearAllMocks()
  resetComposerWaggleStores()
  vi.mocked(api.listWagglePresets).mockResolvedValue([pair()])
  vi.mocked(api.listLineups).mockResolvedValue([lineup()])
  vi.mocked(api.getParallelWaggleDefaults).mockResolvedValue(PARALLEL_DEFAULTS)
})

describe('Lineups', () => {
  it('fills the chips from a lineup, marks it edited, and updates it only on request', async () => {
    vi.mocked(api.saveLineup).mockImplementation((input) =>
      Promise.resolve({ ...lineup(), ...input, id: lineup().id, createdAt: 1, updatedAt: 2 }),
    )
    await startParallel()

    pressDockButton('Lineups')
    expect(screen.queryByRole('menuitem', { name: /^Update/ })).toBeNull()
    fireEvent.click(await screen.findByRole('menuitem', { name: /Fast three/ }))

    expect(useComposerStore.getState().parallelWaggle?.models).toHaveLength(2)
    expect(within(waggleDock()).getByRole('button', { name: 'Lineups' })).toHaveTextContent(
      'Fast three',
    )

    pressDockButton(/^Opus 5\.5/)
    fireEvent.click(await screen.findByRole('button', { name: 'Increase Attempts for Opus 5.5' }))
    expect(within(waggleDock()).getByRole('button', { name: 'Lineups' })).toHaveTextContent(
      'Fast three (edited)',
    )
    // The saved lineup is untouched by the edit.
    expect(api.saveLineup).not.toHaveBeenCalled()

    pressDockButton('Lineups')
    fireEvent.click(await screen.findByRole('menuitem', { name: /Update/ }))
    await waitFor(() => expect(api.saveLineup).toHaveBeenCalledTimes(1))
    expect(api.saveLineup).toHaveBeenCalledWith(
      {
        id: lineup().id,
        name: 'Fast three',
        models: [
          { model: OPUS, thinkingLevel: 'high', attempts: 2 },
          { model: SOL, thinkingLevel: 'medium', attempts: 2 },
        ],
      },
      '/repo',
    )
    await waitFor(() =>
      expect(within(waggleDock()).getByRole('button', { name: 'Lineups' })).toHaveTextContent(
        /^Fast three$/,
      ),
    )
  })

  it('saves the chips as a new lineup, named in the dock', async () => {
    vi.mocked(api.saveLineup).mockImplementation((input) =>
      Promise.resolve({ ...lineup(), ...input, id: lineup().id, createdAt: 1, updatedAt: 1 }),
    )
    await startParallel()
    await addModel('Opus 5\\.5')

    pressDockButton('Lineups')
    fireEvent.click(await screen.findByRole('menuitem', { name: /Save as lineup/ }))
    fireEvent.change(await screen.findByLabelText('Lineup name'), {
      target: { value: 'Solo opus' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() =>
      expect(api.saveLineup).toHaveBeenCalledWith(
        { name: 'Solo opus', models: [{ model: OPUS, thinkingLevel: 'medium', attempts: 1 }] },
        '/repo',
      ),
    )
    await waitFor(() =>
      expect(within(waggleDock()).getByRole('button', { name: 'Lineups' })).toHaveTextContent(
        'Solo opus',
      ),
    )
  })

  it('clears the models, and Manage lineups opens the Waggle Mode page', async () => {
    const { router } = await startParallel()
    await addModel('Opus 5\\.5')

    pressDockButton('Lineups')
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Clear models' }))
    expect(useComposerStore.getState().parallelWaggle?.models).toEqual([])

    pressDockButton('Lineups')
    fireEvent.click(await screen.findByRole('menuitem', { name: /Manage lineups/ }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/pages/waggle'))
  })
})
