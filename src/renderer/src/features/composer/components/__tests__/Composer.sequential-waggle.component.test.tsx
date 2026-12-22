import { WagglePresetId } from '@shared/types/brand'
import { WAGGLE_INHERIT_MODEL } from '@shared/types/waggle'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '@/shared/lib/ipc'
import { useComposerStore } from '../../state/composer-store'
import {
  OPUS,
  pair,
  pressBandButton,
  renderComposer,
  resetComposerWaggleStores,
  SOL,
  typeIntoComposer,
  waggleBand,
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
  }),
}))

/** What jsdom lacks and the editor calls; put back after this file. */
const jsdomAsFound: [object, string, PropertyDescriptor | undefined][] = []

beforeAll(() => {
  for (const [prototype, key, value] of [
    [Range.prototype, 'getBoundingClientRect', () => new DOMRect()],
    [Element.prototype, 'scrollIntoView', () => undefined],
  ] as const) {
    jsdomAsFound.push([prototype, key, Object.getOwnPropertyDescriptor(prototype, key)])
    Object.defineProperty(prototype, key, { configurable: true, writable: true, value })
  }
})

afterAll(() => {
  for (const [prototype, key, descriptor] of jsdomAsFound.splice(0)) {
    if (descriptor) Object.defineProperty(prototype, key, descriptor)
    else Reflect.deleteProperty(prototype, key)
  }
})

/** The band's turn rule button, named by its words: "Up to 8 turns · Auto-stop" or "7 turns". */
const TURNS_BUTTON = /^(Up to )?\d+ turns/

const DEBATE = pair({
  id: WagglePresetId('debate'),
  name: 'Debate',
  isBuiltIn: false,
})

beforeEach(() => {
  vi.clearAllMocks()
  resetComposerWaggleStores()
  vi.mocked(api.listWagglePresets).mockResolvedValue([pair(), DEBATE])
  useComposerStore.getState().setSelectedWagglePreset(pair())
})

function sendButton() {
  return screen.getByRole('button', { name: 'Send message' })
}

describe('Sequential Waggle band', () => {
  it('shows the Pair, its two agents as A → B, and the turn rule', async () => {
    await renderComposer()

    const band = within(waggleBand())
    expect(band.getByRole('button', { name: 'Pair: Code Review' })).toBeVisible()
    expect(band.getByRole('button', { name: /^Agent A: Architect, Opus 5\.5/ })).toBeVisible()
    expect(band.getByRole('button', { name: /^Agent B: Reviewer, GPT-6\.1 Sol/ })).toBeVisible()
    expect(band.getByRole('button', { name: TURNS_BUTTON })).toHaveTextContent(
      'Up to 8 turns · Auto-stop',
    )
  })

  it('is the first row of the composer card, with no dock of its own above it', async () => {
    await renderComposer()

    const card = screen.getByRole('region', { name: 'Composer file drop zone' })
    expect(card.firstElementChild).toBe(waggleBand())
    expect(document.querySelectorAll('.rounded-t-xl')).toHaveLength(0)
    expect(screen.queryByTestId('parallel-variant-tabs')).toBeNull()
  })

  it('applies a change to this message only: the saved Pair is never written', async () => {
    const { onSend } = await renderComposer()
    typeIntoComposer('Review the retry queue')

    pressBandButton(TURNS_BUTTON)
    fireEvent.click(await screen.findByRole('button', { name: 'Decrease Max turns' }))
    fireEvent.click(screen.getByRole('switch', { name: 'Stop early on agreement' }))
    expect(within(waggleBand()).getByRole('button', { name: TURNS_BUTTON })).toHaveTextContent(
      /^7 turns$/,
    )

    pressBandButton(/^Agent A/)
    fireEvent.change(await screen.findByLabelText('Name'), { target: { value: 'Lead' } })
    expect(within(waggleBand()).getByRole('button', { name: /^Agent A: Lead/ })).toBeVisible()
    expect(
      within(waggleBand()).getByRole('button', { name: /Pair: Code Review \(edited\)/ }),
    ).toBeVisible()

    fireEvent.click(sendButton())

    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1))
    const sent = onSend.mock.calls[0]?.[0]
    expect(sent?.waggle).toMatchObject({
      presetId: 'code-review',
      presetName: 'Code Review',
      source: 'user',
    })
    expect(sent?.waggle?.config.stop).toEqual({ stopEarlyOnAgreement: false, maxTurns: 7 })
    expect(sent?.waggle?.config.agents[0].label).toBe('Lead')
    expect(api.saveWagglePreset).not.toHaveBeenCalled()
  })

  it("switches to another Pair, dropping this message's changes", async () => {
    await renderComposer()
    pressBandButton(TURNS_BUTTON)
    fireEvent.click(await screen.findByRole('button', { name: 'Increase Max turns' }))

    pressBandButton(/^Pair: /)
    fireEvent.click(await screen.findByRole('menuitemradio', { name: /Debate/ }))

    expect(useComposerStore.getState().selectedWagglePreset?.id).toBe('debate')
    expect(within(waggleBand()).getByRole('button', { name: TURNS_BUTTON })).toHaveTextContent(
      '8 turns',
    )
  })

  it('starts a custom pair on the Session model, not yet saved', async () => {
    await renderComposer()

    pressBandButton(/^Pair: /)
    fireEvent.click(await screen.findByRole('menuitem', { name: 'New custom pair…' }))

    const current = useComposerStore.getState().selectedWagglePreset
    expect(current?.name).toBe('Custom pair')
    expect(current?.config.agents.map((agent) => agent.model)).toEqual([
      WAGGLE_INHERIT_MODEL,
      WAGGLE_INHERIT_MODEL,
    ])
    expect(
      within(waggleBand()).getByRole('button', { name: /^Agent A: Agent A, Session model/ }),
    ).toBeVisible()
    expect(api.saveWagglePreset).not.toHaveBeenCalled()
  })

  it("saves this message's agents and turns as a new Pair, then runs that Pair", async () => {
    vi.mocked(api.saveWagglePreset).mockImplementation((preset) =>
      Promise.resolve({ ...preset, id: WagglePresetId('mine'), createdAt: 2, updatedAt: 2 }),
    )
    await renderComposer()
    pressBandButton(TURNS_BUTTON)
    fireEvent.click(await screen.findByRole('button', { name: 'Increase Max turns' }))

    pressBandButton(/^Pair: /)
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Save as pair…' }))
    fireEvent.change(await screen.findByLabelText('Pair name'), { target: { value: 'My review' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(api.saveWagglePreset).toHaveBeenCalledTimes(1))
    const [saved, projectPath] = vi.mocked(api.saveWagglePreset).mock.calls[0] ?? []
    expect(saved).toMatchObject({ id: '', name: 'My review', isBuiltIn: false })
    expect(saved?.config.stop.maxTurns).toBe(9)
    expect(saved?.config.agents.map((agent) => agent.model)).toEqual([OPUS, SOL])
    expect(projectPath).toBe('/repo')
    await waitFor(() => expect(useComposerStore.getState().selectedWagglePreset?.id).toBe('mine'))
    expect(within(waggleBand()).getByRole('button', { name: 'Pair: My review' })).toBeVisible()
  })

  it('shows a failed save as an error in the form and keeps the message as it is', async () => {
    vi.mocked(api.saveWagglePreset).mockRejectedValue(new Error('Disk full'))
    await renderComposer()

    pressBandButton(/^Pair: /)
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Save as pair…' }))
    fireEvent.change(await screen.findByLabelText('Pair name'), { target: { value: 'My review' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    expect(await screen.findByText('Disk full')).toBeVisible()
    expect(useComposerStore.getState().selectedWagglePreset?.id).toBe('code-review')
  })
})
