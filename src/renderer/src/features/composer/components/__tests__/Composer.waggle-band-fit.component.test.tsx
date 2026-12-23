import { SupportedModelId } from '@shared/types/brand'
import { WAGGLE_INHERIT_MODEL } from '@shared/types/waggle'
import type { ThinkingLevel } from '@shared/types/settings'
import { act, fireEvent, screen, within } from '@testing-library/react'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '@/shared/lib/ipc'
import { useComposerStore } from '../../state/composer-store'
import {
  lineup,
  OPUS,
  pair,
  PARALLEL_DEFAULTS,
  patchJsdomForComposer,
  renderComposer,
  resetComposerWaggleStores,
  SOL,
  waggleBand,
} from './composer-waggle.test-support'

/*
 * The band is one line at the composer's usual width (about 680px, so a 652px band) with up to
 * three models, and the models beyond that fold into "+N". jsdom lays nothing out, so these tests
 * check the structure that keeps it on one line and feed the band's width to the layout code.
 */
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

const USUAL_BAND_WIDTH = 652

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

afterEach(() => {
  vi.unstubAllGlobals()
})

function bandRow() {
  return screen.getByTestId('composer-waggle-band-row')
}

function entry(model: SupportedModelId, thinkingLevel: ThinkingLevel = 'medium', attempts = 1) {
  return { model, thinkingLevel, attempts }
}

function startWith(...models: ReturnType<typeof entry>[]) {
  act(() => useComposerStore.getState().setParallelWaggle({ models, lineup: null, overrides: {} }))
}

/** A ResizeObserver that reports one width for whatever it observes. */
function bandWidthIs(width: number) {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      readonly callback: ResizeObserverCallback
      constructor(callback: ResizeObserverCallback) {
        this.callback = callback
      }
      observe(target: Element) {
        const entry: ResizeObserverEntry = {
          target,
          contentRect: new DOMRect(0, 0, width, 0),
          borderBoxSize: [],
          contentBoxSize: [],
          devicePixelContentBoxSize: [],
        }
        this.callback([entry], this)
      }
      unobserve() {}
      disconnect() {}
    },
  )
}

/** The band applies the width it measured on the next animation frame. */
async function bandWidthApplied() {
  await act(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())))
  await act(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())))
}

function modelChips() {
  return within(bandRow()).queryAllByRole('button', { name: /, (1|\d) attempts?$/ })
}

describe('The Parallel band is one line', () => {
  it('never wraps its row, except in a very narrow card', async () => {
    await renderComposer()
    startWith(entry(OPUS), entry(SOL))

    const row = await screen.findByTestId('composer-waggle-band-row')
    expect(row).toHaveClass('flex-nowrap')
    expect(row.classList).not.toContain('flex-wrap')
    expect(row).toHaveClass('@max-sm/waggle-band:flex-wrap')
    expect(waggleBand()).toContainElement(row)
  })

  it('keeps Add, Lineups and Add prompt variant to an icon once there are models', async () => {
    await renderComposer()
    startWith(entry(OPUS), entry(SOL))

    for (const name of ['Add model', 'Lineups', 'Add prompt variant']) {
      const button = within(bandRow()).getByRole('button', { name })
      expect(button).toHaveAttribute('title')
      expect(button.textContent).toBe('')
    }
  })

  it('spells out Add model and Start from lineup while the band is empty', async () => {
    await renderComposer()
    startWith()

    expect(within(bandRow()).getByRole('button', { name: 'Add model' })).toHaveTextContent(
      'Add model',
    )
    expect(within(bandRow()).getByRole('button', { name: 'Lineups' })).toHaveTextContent(
      'Start from lineup',
    )
  })

  it('shows a thinking level on a chip only when it is neither the default nor off', async () => {
    await renderComposer()
    startWith(
      entry(OPUS, 'medium'),
      entry(SOL, 'high'),
      entry(SupportedModelId('google/neon'), 'off'),
    )

    const chips = modelChips()
    expect(chips[0]?.textContent).toBe('Opus 5.5')
    expect(chips[1]?.textContent).toBe('GPT-6.1 SolHigh')
    // The full wording stays in the name and the tooltip.
    expect(chips[0]).toHaveAttribute('aria-label', 'Opus 5.5, Medium, 1 attempt')
    expect(chips[0]).toHaveAttribute('title', 'Opus 5.5, Medium, 1 attempt')
    expect(chips[2]).toHaveAttribute('aria-label', expect.stringMatching(/, Off, 1 attempt$/))
    expect(chips[2]?.textContent).not.toMatch(/Off/)
  })

  it('shows three models in one line at the usual width, and no "+N"', async () => {
    bandWidthIs(USUAL_BAND_WIDTH)
    await renderComposer()
    startWith(entry(OPUS), entry(SOL), entry(SupportedModelId('google/neon')))

    await bandWidthApplied()
    expect(modelChips()).toHaveLength(3)
    expect(within(bandRow()).queryByRole('button', { name: /more models?$/ })).toBeNull()
  })

  it('folds the models beyond three into "+N", which lists them with their settings', async () => {
    bandWidthIs(USUAL_BAND_WIDTH)
    await renderComposer()
    startWith(
      entry(OPUS),
      entry(SOL),
      entry(SupportedModelId('google/neon')),
      entry(SupportedModelId('google/flash')),
      entry(SupportedModelId('google/pro'), 'high', 2),
    )

    await bandWidthApplied()
    expect(modelChips()).toHaveLength(3)
    const more = within(bandRow()).getByRole('button', { name: '2 more models' })
    expect(more).toHaveTextContent('+2')

    fireEvent.click(more)
    const panel = await screen.findByRole('dialog', { name: 'More models' })
    expect(within(panel).getAllByRole('region')).toHaveLength(2)
    // A hidden model can still change: raise the last one's attempts, then remove the other.
    fireEvent.click(within(panel).getByRole('button', { name: 'Increase Attempts for Pro' }))
    expect(useComposerStore.getState().parallelWaggle?.models[4]?.attempts).toBe(3)
    fireEvent.click(within(panel).getByRole('button', { name: 'Remove Flash' }))
    expect(useComposerStore.getState().parallelWaggle?.models).toHaveLength(4)
  })

  it('shows every model as a chip in a wide card', async () => {
    bandWidthIs(1000)
    await renderComposer()
    startWith(
      entry(OPUS),
      entry(SOL),
      entry(SupportedModelId('google/neon')),
      entry(SupportedModelId('google/flash')),
    )

    await bandWidthApplied()
    expect(modelChips()).toHaveLength(4)
    expect(within(bandRow()).queryByRole('button', { name: /more models?$/ })).toBeNull()
  })

  it('names the lineup the chips came from, where there is no longer room for "Start from lineup"', async () => {
    await renderComposer()
    startWith(entry(OPUS), entry(SOL))
    act(() => {
      const draft = useComposerStore.getState().parallelWaggle
      if (draft) {
        useComposerStore.getState().setParallelWaggle({
          ...draft,
          lineup: { id: lineup().id, name: 'Fast three', models: draft.models },
        })
      }
    })

    expect(within(bandRow()).getByRole('button', { name: 'Lineups' })).toHaveTextContent(
      'Fast three',
    )
  })
})

describe('The Sequential band is one line', () => {
  it('never wraps its row, and keeps the turn rule short with its full wording as the name', async () => {
    await renderComposer()
    act(() => useComposerStore.getState().setSelectedWagglePreset(pair()))

    const row = await screen.findByTestId('composer-waggle-band-row')
    expect(row).toHaveClass('flex-nowrap')
    expect(row.classList).not.toContain('flex-wrap')
    const turns = within(row).getByRole('button', {
      name: 'Turns: up to 8 turns, stops early on agreement',
    })
    expect(turns).toHaveTextContent('≤ 8 turns')
  })

  it('lets the pair and the agents shrink, so a narrow card truncates them instead of overflowing', async () => {
    await renderComposer()
    act(() => useComposerStore.getState().setSelectedWagglePreset(pair()))

    const row = await screen.findByTestId('composer-waggle-band-row')
    for (const name of [/^Pair: /, /^Agent A: /, /^Agent B: /]) {
      const slot = within(row).getByRole('button', { name }).parentElement?.parentElement
      expect(slot).toHaveClass('min-w-0')
      expect(slot?.parentElement).toBe(row)
    }
    // The mode and the turn rule keep their size: they are short.
    expect(within(row).getByRole('button', { name: /^Turns: / })).toHaveClass('shrink-0')
  })

  it('leaves out the model of an agent that inherits the Session model', async () => {
    await renderComposer()
    const inherited = pair({
      config: {
        ...pair().config,
        agents: [
          { label: 'Architect', model: WAGGLE_INHERIT_MODEL, roleDescription: '', color: 'blue' },
          { label: 'Reviewer', model: SOL, roleDescription: '', color: 'amber' },
        ],
      },
    })
    act(() => useComposerStore.getState().setSelectedWagglePreset(inherited))

    const first = await screen.findByRole('button', { name: /^Agent A: Architect, Session model/ })
    expect(first).toHaveTextContent(/^Architect$/)
    expect(
      screen.getByRole('button', { name: /^Agent B: Reviewer, GPT-6\.1 Sol/ }),
    ).toHaveTextContent('ReviewerGPT-6.1 Sol')
  })
})
