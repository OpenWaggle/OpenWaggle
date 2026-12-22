import { SessionId, SupportedModelId, WagglePresetId } from '@shared/types/brand'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import type { WagglePreset } from '@shared/types/waggle'
import { QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SessionFollowUpQueueSnapshot } from '@/features/chat/hooks'
import { useBranchSummaryStore } from '@/features/chat/state/branch-summary-store'
import { useComposerStore } from '@/features/composer/state'
import { useProviderStore } from '@/features/providers/state'
import { usePreferencesStore } from '@/features/settings/state'
import { createRendererQueryClient } from '@/queries/query-client'
import { api } from '@/shared/lib/ipc'
import { renderInMemoryRouter } from '@/test-utils/memory-router'
import { ChatPanelContent } from '../ChatPanel'
import { createSections } from './ChatPanel.test-utils'
import { queued } from './request-and-queue-dock.test-support'

/*
 * The Waggle controls are a band inside the composer card (ADR 0100), so the docks above the card
 * stay fused to it: the session setup dock and the queue sit directly on the card. A Parallel
 * Waggle replaces "Current checkout" in the setup dock with where its Attempts run.
 */
vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    activateSessionResourceOwner: vi.fn(),
    getSettings: vi.fn().mockResolvedValue({}),
    updateSettings: vi.fn().mockResolvedValue({ ok: true }),
    getProviderModels: vi.fn().mockResolvedValue([]),
    getProjectPreferences: vi.fn().mockResolvedValue({}),
    getDefaultThinkingLevel: vi.fn().mockResolvedValue('medium'),
    getGitStatus: vi.fn().mockResolvedValue(null),
    listGitBranches: vi.fn().mockResolvedValue({ currentBranch: 'main', branches: [] }),
    listChangeRequests: vi.fn().mockResolvedValue({ ok: true, changeRequests: [] }),
    checkSessionWorktree: vi.fn().mockResolvedValue({ exists: false }),
    onGitWorkingTreeChanged: vi.fn(() => () => undefined),
    prepareAttachments: vi.fn().mockResolvedValue([]),
    getVoiceModelStatus: vi.fn().mockResolvedValue({ state: 'idle' }),
    listExtensionContributions: vi.fn().mockResolvedValue({ projectPaths: [], entries: [] }),
    onWaggleEvent: vi.fn(() => () => undefined),
    onWaggleTurnEvent: vi.fn(() => () => undefined),
    getParallelWaggleDefaults: vi.fn(),
    createParallelWaggleGroup: vi.fn(),
  }),
}))

const queueMock = vi.hoisted(() => {
  const mock: { snapshot: SessionFollowUpQueueSnapshot } = {
    snapshot: { state: 'running', revision: 1, activeRunId: null, items: [], waitingOnEdit: false },
  }
  return mock
})

vi.mock('@/features/chat/hooks/useSessionFollowUpQueue', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useSessionFollowUpQueue: () => ({
    snapshot: queueMock.snapshot,
    error: null,
    refresh: vi.fn(),
    beginEdit: vi.fn(),
    withdraw: vi.fn(),
    enqueue: vi.fn(),
  }),
}))

const OPUS = SupportedModelId('anthropic/opus')
const SOL = SupportedModelId('openai/sol')

const PAIR: WagglePreset = {
  id: WagglePresetId('code-review'),
  name: 'Code Review',
  description: '',
  config: {
    mode: 'sequential',
    agents: [
      { label: 'Architect', model: OPUS, roleDescription: 'Reviews design.', color: 'blue' },
      { label: 'Reviewer', model: SOL, roleDescription: 'Checks tests.', color: 'amber' },
    ],
    stop: { stopEarlyOnAgreement: true, maxTurns: 8 },
  },
  isBuiltIn: true,
  createdAt: 1,
  updatedAt: 1,
}

const PARALLEL_DEFAULTS = {
  workspace: 'separate-worktrees',
  autoFuse: false,
  fusionModel: null,
  fusionThinkingLevel: 'medium',
} as const

let restoreJsdom: () => void

beforeAll(() => {
  // What the editor calls and jsdom lacks.
  const patched: [object, string, PropertyDescriptor | undefined][] = []
  for (const [prototype, key, value] of [
    [Range.prototype, 'getBoundingClientRect', () => new DOMRect()],
    [Element.prototype, 'scrollIntoView', () => undefined],
  ] as const) {
    patched.push([prototype, key, Object.getOwnPropertyDescriptor(prototype, key)])
    Object.defineProperty(prototype, key, { configurable: true, writable: true, value })
  }
  restoreJsdom = () => {
    for (const [prototype, key, descriptor] of patched.splice(0)) {
      if (descriptor) Object.defineProperty(prototype, key, descriptor)
      else Reflect.deleteProperty(prototype, key)
    }
  }
})

afterEach(() => {
  restoreJsdom()
})

beforeEach(() => {
  vi.clearAllMocks()
  useBranchSummaryStore.setState(useBranchSummaryStore.getInitialState())
  useComposerStore.setState(useComposerStore.getInitialState())
  usePreferencesStore.setState({
    ...usePreferencesStore.getInitialState(),
    settings: { ...DEFAULT_SETTINGS, projectPath: '/test/project', selectedModel: OPUS },
    isLoaded: true,
  })
  useProviderStore.setState({ ...useProviderStore.getInitialState(), providerModels: [] })
  queueMock.snapshot = {
    state: 'running',
    revision: 1,
    activeRunId: null,
    items: [],
    waitingOnEdit: false,
  }
  vi.mocked(api.getParallelWaggleDefaults).mockResolvedValue(PARALLEL_DEFAULTS)
})

async function renderChat(
  composer: Parameters<typeof createSections>[1] = {
    isFirstMessage: true,
    projectPath: '/test/project',
  },
) {
  return await renderInMemoryRouter(
    <QueryClientProvider client={createRendererQueryClient()}>
      <ChatPanelContent sections={createSections({}, composer)} />
    </QueryClientProvider>,
  )
}

function startParallel() {
  act(() =>
    useComposerStore.getState().setParallelWaggle({
      models: [
        { model: OPUS, thinkingLevel: 'medium', attempts: 1 },
        { model: SOL, thinkingLevel: 'medium', attempts: 1 },
      ],
      lineup: null,
      overrides: {},
    }),
  )
}

/** The composer card, which holds the Waggle band. */
function composerCard() {
  return screen.getByRole('region', { name: 'Composer file drop zone' })
}

/** The shells the dock draws above a card, open at the bottom. */
function dockShells(root: ParentNode) {
  return [...root.querySelectorAll('.rounded-t-xl')]
}

describe('The Waggle band and the docks above the composer card', () => {
  it('puts a Parallel Waggle band inside the card and keeps the setup dock fused to it', async () => {
    await renderChat()
    startParallel()

    const band = await screen.findByTestId('composer-waggle-band')
    const card = composerCard()
    expect(card).toContainElement(band)
    expect(band).toHaveClass('border-b', 'border-border')
    // The band is the card's first row.
    expect(card.firstElementChild).toBe(band)
    // The composer holds no second dock, and the one dock above it is the session setup.
    const composer = card.parentElement
    expect(dockShells(composer ?? document.body)).toEqual([])
    const setup = screen.getByRole('group', { name: 'Session setup' })
    expect(dockShells(composer?.parentElement ?? document.body)).toEqual(dockShells(setup))
    expect(setup.nextElementSibling).toBe(composer)
  })

  it('keeps the queue fused to the card during a Sequential Waggle', async () => {
    queueMock.snapshot = {
      state: 'running',
      revision: 1,
      activeRunId: 'run-1',
      items: [queued('first')],
      waitingOnEdit: false,
    }
    await renderChat({
      activeSessionId: SessionId('session-1'),
      isFirstMessage: false,
      isLoading: true,
      status: 'streaming',
    })
    act(() => useComposerStore.getState().setSelectedWagglePreset(PAIR))

    const band = await screen.findByTestId('composer-waggle-band')
    const card = composerCard()
    expect(card).toContainElement(band)
    expect(within(band).getByRole('button', { name: 'Pair: Code Review' })).toBeVisible()
    // The queue's shell ends the dock, and the composer has no dock of the Waggle's under it.
    const dock = document.querySelector('[data-chat-dock]')
    expect(
      dock?.firstElementChild?.lastElementChild?.contains(screen.getByText('first message')),
    ).toBe(true)
    expect(dockShells(dock ?? document.body)).toHaveLength(1)
    const composer = card.parentElement
    expect(dockShells(composer ?? document.body)).toEqual([])
    expect(composer).toBe(dock?.nextElementSibling?.lastElementChild)
  })

  it('puts the A/B prompt tabs inside the card, under the band and above the editor', async () => {
    await renderChat()
    startParallel()
    fireEvent.click(await screen.findByRole('button', { name: 'Add prompt variant' }))

    const tabs = await screen.findByTestId('parallel-variant-tabs')
    const card = composerCard()
    expect(card).toContainElement(tabs)
    const band = screen.getByTestId('composer-waggle-band')
    expect(band.compareDocumentPosition(tabs) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    const editor = within(card).getByRole('textbox', { name: 'Message input' })
    expect(tabs.compareDocumentPosition(editor) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    // The tabs carry the "+" now, so the band offers one button of that name no more.
    expect(within(band).queryByRole('button', { name: 'Add prompt variant' })).toBeNull()
  })

  it('shows no band and no tabs for a plain session', async () => {
    await renderChat()

    expect(screen.queryByTestId('composer-waggle-band')).toBeNull()
    expect(screen.queryByTestId('parallel-variant-tabs')).toBeNull()
  })
})

describe('Where Attempts run, in the setup dock', () => {
  it('replaces "Current checkout" for a Parallel Waggle, and puts it back when it ends', async () => {
    await renderChat()
    expect(screen.getByRole('button', { name: 'Workspace kind: Current checkout' })).toBeVisible()

    startParallel()

    const setup = screen.getByRole('group', { name: 'Session setup' })
    expect(within(setup).queryByRole('button', { name: /^Workspace kind/ })).toBeNull()
    const control = within(setup).getByRole('button', {
      name: 'Where attempts run: Separate worktrees',
    })
    expect(control).toBeVisible()
    // The project and branch controls stay on either side of it.
    expect(within(setup).getByRole('button', { name: /^Project:/ })).toBeVisible()
    expect(within(setup).getByRole('button', { name: /^Run target:/ })).toBeVisible()

    act(() => useComposerStore.getState().setParallelWaggle(null))
    expect(screen.getByRole('button', { name: 'Workspace kind: Current checkout' })).toBeVisible()
  })

  it('keeps "Current checkout" for a Sequential Waggle', async () => {
    await renderChat()
    act(() => useComposerStore.getState().setSelectedWagglePreset(PAIR))

    await screen.findByTestId('composer-waggle-band')
    expect(screen.getByRole('button', { name: 'Workspace kind: Current checkout' })).toBeVisible()
    expect(screen.queryByRole('button', { name: /^Where attempts run/ })).toBeNull()
  })

  it('offers no workspace control in a Chat, which has no folder to share or branch', async () => {
    usePreferencesStore.setState({ settings: { ...DEFAULT_SETTINGS, projectPath: null } })
    await renderChat({ activeSessionId: null, isFirstMessage: true, projectPath: null })
    startParallel()

    await screen.findByTestId('composer-waggle-band')
    expect(screen.queryByRole('button', { name: /^Where attempts run/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /^Workspace kind/ })).toBeNull()
  })

  it("sends this message's choice with the group and leaves the saved default alone", async () => {
    vi.mocked(api.createParallelWaggleGroup).mockResolvedValue({
      status: 'refused',
      code: 'not-implemented',
      message: 'Parallel Waggle is not available yet.',
    })
    await renderChat()
    startParallel()
    act(() => useComposerStore.getState().setInput('Retry failed uploads'))

    fireEvent.click(screen.getByRole('button', { name: 'Where attempts run: Separate worktrees' }))
    fireEvent.click(await screen.findByRole('menuitemradio', { name: /Shared folder/ }))
    expect(
      await screen.findByRole('button', { name: 'Where attempts run: Shared folder' }),
    ).toBeVisible()
    expect(useComposerStore.getState().parallelWaggle?.overrides).toEqual({
      workspace: 'shared-folder',
    })

    const send = screen.getByRole('button', { name: 'Send message' })
    await waitFor(() => expect(send).toBeEnabled())
    fireEvent.click(send)

    await waitFor(() => expect(api.createParallelWaggleGroup).toHaveBeenCalledTimes(1))
    expect(api.createParallelWaggleGroup).toHaveBeenCalledWith(
      expect.objectContaining({ projectPath: '/test/project', workspace: 'shared-folder' }),
    )
  })
})
