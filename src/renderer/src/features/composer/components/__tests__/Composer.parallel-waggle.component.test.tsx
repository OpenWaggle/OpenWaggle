import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { useChatStore } from '@/features/chat/state'
import { api } from '@/shared/lib/ipc'
import { useComposerStore } from '../../state/composer-store'
import {
  addModel,
  AUTO,
  lineup,
  OPUS,
  pair,
  patchJsdomForComposer,
  PARALLEL_DEFAULTS,
  pickFromModelPicker,
  pressDockButton,
  renderComposer,
  resetComposerWaggleStores,
  sendButton,
  startParallel,
  typeIntoComposer,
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

describe('Model Picker modes', () => {
  it('switches between Parallel Waggle, Sequential Waggle and a plain model', async () => {
    await renderComposer()

    await pickFromModelPicker('Parallel Waggle')
    expect(useComposerStore.getState().parallelWaggle).not.toBeNull()
    // The picker's trigger names the mode where a model's name stood.
    expect(document.querySelector('[aria-haspopup="listbox"]')).toHaveTextContent('Parallel Waggle')
    expect(
      within(waggleDock()).getByRole('button', { name: 'Waggle mode: Parallel' }),
    ).toBeVisible()

    await pickFromModelPicker('Sequential Waggle')
    await waitFor(() =>
      expect(useComposerStore.getState().selectedWagglePreset?.name).toBe('Code Review'),
    )
    expect(useComposerStore.getState().parallelWaggle).toBeNull()
    expect(document.querySelector('[aria-haspopup="listbox"]')).toHaveTextContent('Code Review')
    expect(within(waggleDock()).getByRole('button', { name: 'Pair: Code Review' })).toBeVisible()

    await pickFromModelPicker('GPT-6.1 Sol')
    expect(useComposerStore.getState().selectedWagglePreset).toBeNull()
    expect(screen.queryByTestId('composer-waggle-dock')).toBeNull()
  })

  it('leaves Waggle from the dock mode menu', async () => {
    await startParallel()

    pressDockButton('Waggle mode: Parallel')
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Standard session' }))

    expect(useComposerStore.getState().parallelWaggle).toBeNull()
    expect(screen.queryByTestId('composer-waggle-dock')).toBeNull()
  })

  it('offers no Sequential Waggle in a Chat, which has no project (ADR 0076)', async () => {
    useChatStore.setState({ draftSession: { projectPath: null } })
    await renderComposer()

    const trigger = document.querySelector<HTMLElement>('[aria-haspopup="listbox"]')
    if (!trigger) throw new Error('no Model Picker')
    fireEvent.click(trigger)

    expect(await screen.findByRole('option', { name: 'Parallel Waggle' })).toBeVisible()
    expect(screen.queryByRole('option', { name: 'Sequential Waggle' })).toBeNull()
  })
})

describe('Parallel Waggle dock', () => {
  it('starts empty, and never offers the virtual Auto model as an Attempt', async () => {
    await startParallel()

    expect(within(waggleDock()).getByRole('button', { name: 'Add model' })).toBeVisible()
    expect(within(waggleDock()).getByRole('button', { name: 'Lineups' })).toHaveTextContent(
      'Start from lineup',
    )
    expect(screen.getByTestId('parallel-send-hint')).toHaveTextContent(
      'Choose at least two attempts',
    )

    pressDockButton('Add model')
    await screen.findByRole('menuitem', { name: /Opus 5\.5/ })
    expect(
      screen.queryByRole('menuitem', { name: new RegExp(AUTO.split('/')[1] ?? 'Auto') }),
    ).toBeNull()
    expect(screen.queryByRole('menuitem', { name: /Auto/ })).toBeNull()
  })

  it('keeps Send off until two attempts in all, saying what is missing', async () => {
    await startParallel()
    typeIntoComposer('Retry failed uploads')
    expect(sendButton()).toBeDisabled()

    await addModel('Opus 5\\.5')
    expect(screen.getByTestId('parallel-send-hint')).toHaveTextContent(
      'Add one more model or attempt',
    )
    expect(sendButton()).toBeDisabled()

    // A second model brings the total to two.
    await addModel('GPT-6\\.1 Sol')
    await waitFor(() => expect(sendButton()).toBeEnabled())
    expect(screen.getByTestId('parallel-send-hint')).toHaveTextContent('Send to 2 attempts')
  })

  it('counts Attempts of one model from its chip popover, between 1 and 4', async () => {
    await startParallel()
    typeIntoComposer('Compare')
    await addModel('Opus 5\\.5')

    // One attempt is "1 attempt" in the chip's name, never "1 attempts".
    pressDockButton(/^Opus 5\.5, .*, 1 attempt$/)
    const increase = await screen.findByRole('button', { name: 'Increase Attempts for Opus 5.5' })
    fireEvent.click(increase)

    expect(useComposerStore.getState().parallelWaggle?.models).toEqual([
      { model: OPUS, thinkingLevel: 'medium', attempts: 2 },
    ])
    await waitFor(() => expect(sendButton()).toBeEnabled())
    expect(
      within(waggleDock()).getByRole('button', { name: /^Opus 5\.5, .*, 2 attempts$/ }),
    ).toHaveTextContent('×2')

    fireEvent.click(screen.getByRole('button', { name: 'Remove Opus 5.5' }))
    expect(useComposerStore.getState().parallelWaggle?.models).toEqual([])
  })

  it('sets the thinking level of one model without touching the others', async () => {
    await startParallel()
    await addModel('Opus 5\\.5')
    await addModel('GPT-6\\.1 Sol')

    pressDockButton(/^GPT-6\.1 Sol/)
    fireEvent.change(await screen.findByLabelText('Thinking'), { target: { value: 'high' } })

    expect(useComposerStore.getState().parallelWaggle?.models.map((m) => m.thinkingLevel)).toEqual([
      'medium',
      'high',
    ])
  })

  it('adds, switches and removes prompt variants from the Options popover and variant tabs', async () => {
    await startParallel()
    await addModel('Opus 5\\.5')
    typeIntoComposer('Concise prompt A')

    pressDockButton('Separate worktrees · Fuse later')
    fireEvent.click(await screen.findByRole('button', { name: 'Add prompt variant' }))

    const tablist = await screen.findByTestId('parallel-variant-tabs')
    expect(within(tablist).getByRole('tab', { name: 'Prompt variant A' })).toHaveAttribute(
      'aria-selected',
      'false',
    )
    expect(within(tablist).getByRole('tab', { name: 'Prompt variant B' })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    expect(screen.getByTestId('parallel-send-hint')).toHaveTextContent('Send to 2 attempts')

    typeIntoComposer('Detailed prompt B')
    fireEvent.click(within(tablist).getByRole('tab', { name: 'Prompt variant A' }))
    expect(useComposerStore.getState().input).toBe('Concise prompt A')

    fireEvent.click(within(tablist).getByRole('button', { name: 'Remove variant B' }))
    expect(screen.queryByTestId('parallel-variant-tabs')).toBeNull()
    expect(useComposerStore.getState().input).toBe('Concise prompt A')
  })
})
