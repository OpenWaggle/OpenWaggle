import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '@/shared/lib/ipc'
import { useComposerStore } from '../../state/composer-store'
import {
  addModel,
  groupSummary,
  lineup,
  OPUS,
  pair,
  patchJsdomForComposer,
  PARALLEL_DEFAULTS,
  pressBandButton,
  resetComposerWaggleStores,
  sendButton,
  SOL,
  startParallel,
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

describe('Sending a Parallel Waggle', () => {
  async function readyToSend() {
    const view = await startParallel()
    typeIntoComposer('Retry failed uploads with backoff')
    await addModel('Opus 5\\.5')
    await addModel('GPT-6\\.1 Sol')
    await waitFor(() => expect(sendButton()).toBeEnabled())
    return view
  }

  it("sends the prompt and attempts to the group, then opens the group's Overview", async () => {
    vi.mocked(api.createParallelWaggleGroup).mockResolvedValue({
      status: 'applied',
      group: groupSummary(),
      createdMemberIds: [],
    })
    const { router, onSend } = await readyToSend()

    fireEvent.click(sendButton())

    await waitFor(() => expect(api.createParallelWaggleGroup).toHaveBeenCalledTimes(1))
    expect(api.createParallelWaggleGroup).toHaveBeenCalledWith(
      expect.objectContaining({
        projectPath: '/repo',
        prompt: { text: 'Retry failed uploads with backoff', attachments: [] },
        models: [
          { model: OPUS, thinkingLevel: 'medium', attempts: 1 },
          { model: SOL, thinkingLevel: 'medium', attempts: 1 },
        ],
      }),
    )
    // The page's defaults are not overridden, so the command leaves them out.
    const command = vi.mocked(api.createParallelWaggleGroup).mock.calls[0]?.[0]
    expect(command).not.toHaveProperty('workspace')
    expect(command).not.toHaveProperty('fusion')
    await waitFor(() => expect(router.state.location.pathname).toBe('/parallel-waggle/group-1'))
    expect(onSend).not.toHaveBeenCalled()
    expect(useComposerStore.getState().parallelWaggle).toBeNull()
    expect(useComposerStore.getState().input).toBe('')
  })

  it('overrides the auto-fuse default for this message only', async () => {
    vi.mocked(api.getParallelWaggleDefaults).mockResolvedValue({
      ...PARALLEL_DEFAULTS,
      fusionModel: SOL,
    })
    vi.mocked(api.createParallelWaggleGroup).mockResolvedValue({
      status: 'applied',
      group: groupSummary(),
      createdMemberIds: [],
    })
    await readyToSend()
    expect(within(waggleBand()).getByRole('button', { name: 'Fuse later' })).toBeVisible()

    pressBandButton('Fuse later')
    fireEvent.click(await screen.findByRole('switch', { name: 'Fuse automatically' }))
    expect(within(waggleBand()).getByRole('button', { name: 'Auto-fuse' })).toBeVisible()

    fireEvent.click(sendButton())

    await waitFor(() => expect(api.createParallelWaggleGroup).toHaveBeenCalledTimes(1))
    const command = vi.mocked(api.createParallelWaggleGroup).mock.calls[0]?.[0]
    expect(command).toEqual(
      expect.objectContaining({
        fusion: { autoFuse: true, fusionModel: SOL, fusionThinkingLevel: 'medium' },
      }),
    )
    // Where Attempts run was not overridden here: the Host applies the page's default.
    expect(command).not.toHaveProperty('workspace')
    // The saved defaults on the Waggle Mode page are never written from here.
    expect(api.getParallelWaggleDefaults).toHaveBeenCalled()
  })

  it('offers only the fuse settings in its popover: where Attempts run is the upper dock', async () => {
    await readyToSend()

    pressBandButton('Fuse later')

    const popover = await screen.findByRole('dialog', { name: 'Fuse options for this message' })
    expect(within(popover).getByRole('switch', { name: 'Fuse automatically' })).toBeVisible()
    expect(within(popover).queryByRole('radiogroup', { name: 'Where attempts run' })).toBeNull()
    expect(within(popover).queryByRole('button', { name: 'Add prompt variant' })).toBeNull()
  })

  it('needs a Fusion model when this message turns auto-fuse on with none set', async () => {
    await readyToSend()

    pressBandButton('Fuse later')
    fireEvent.click(await screen.findByRole('switch', { name: 'Fuse automatically' }))

    expect(screen.getByTestId('parallel-send-hint')).toHaveTextContent('Choose a Fusion model')
    fireEvent.change(screen.getByLabelText('Fusion model'), { target: { value: SOL } })
    expect(screen.getByTestId('parallel-send-hint')).toHaveTextContent('Send to 2 attempts')
  })

  it("shows the Host's refusal as an error and keeps the draft, as while the service is not implemented", async () => {
    vi.mocked(api.createParallelWaggleGroup).mockResolvedValue({
      status: 'refused',
      code: 'not-implemented',
      message: 'Parallel Waggle is not available yet.',
    })
    const { onToast, router } = await readyToSend()

    fireEvent.click(sendButton())

    await waitFor(() =>
      expect(onToast).toHaveBeenCalledWith('Parallel Waggle is not available yet.'),
    )
    expect(router.state.location.pathname).toBe('/')
    expect(useComposerStore.getState().input).toBe('Retry failed uploads with backoff')
    expect(useComposerStore.getState().parallelWaggle?.models).toHaveLength(2)
  })

  it('shows a failed call as an error and keeps the draft', async () => {
    vi.mocked(api.createParallelWaggleGroup).mockRejectedValue(new Error('Host unreachable'))
    const { onToast } = await readyToSend()

    fireEvent.click(sendButton())

    await waitFor(() => expect(onToast).toHaveBeenCalledWith('Host unreachable'))
    expect(useComposerStore.getState().input).toBe('Retry failed uploads with backoff')
  })

  it('ignores a second Send while the first create-group request is still in flight', async () => {
    let resolveCreate!: (value: {
      readonly status: 'applied'
      readonly group: ReturnType<typeof groupSummary>
      readonly createdMemberIds: readonly []
    }) => void
    vi.mocked(api.createParallelWaggleGroup).mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveCreate = resolve
        }),
    )
    await readyToSend()

    fireEvent.click(sendButton())
    fireEvent.click(sendButton())

    await waitFor(() => expect(api.createParallelWaggleGroup).toHaveBeenCalledTimes(1))
    resolveCreate({ status: 'applied', group: groupSummary(), createdMemberIds: [] })
    await waitFor(() => expect(useComposerStore.getState().parallelWaggle).toBeNull())
    expect(api.createParallelWaggleGroup).toHaveBeenCalledTimes(1)
  })
})
