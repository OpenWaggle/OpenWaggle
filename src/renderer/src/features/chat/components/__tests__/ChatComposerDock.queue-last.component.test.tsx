import type { AgentLoopInteraction } from '@shared/types/agent-loop-interaction'
import { SessionId, SessionNodeId, SupportedModelId } from '@shared/types/brand'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { SessionFollowUpQueueSnapshot } from '@/features/chat/hooks'
import { useBranchSummaryStore } from '@/features/chat/state/branch-summary-store'
import { useComposerStore, useQueuedMessageEditStore } from '@/features/composer/state'
import { usePreferencesStore } from '@/features/settings/state'
import { ChatPanelContent } from '../ChatPanel'
import { createSections } from './ChatPanel.test-utils'
import { queued, REQUEST } from './request-and-queue-dock.test-support'

/*
 * Nothing comes between the queue and the composer, in the main window as in the pop-out: the
 * queue's shell, open at its bottom, sits on the composer. With a request docked as well, the queue
 * had floated above it and the request sat between the queue and the composer, in the smallest
 * pop-out and in the main window alike. Whatever asks the user something goes above the queue, in
 * the page as on screen, so Tab and the dock's scroll keys meet it first.
 */
vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    activateSessionResourceOwner: vi.fn(),
    getSettings: vi.fn().mockResolvedValue({}),
    getProviderModels: vi.fn().mockResolvedValue([]),
    getProjectPreferences: vi.fn().mockResolvedValue({}),
    getGitStatus: vi.fn().mockResolvedValue(null),
    listGitBranches: vi.fn().mockResolvedValue({ currentBranch: 'main', branches: [] }),
    onGitWorkingTreeChanged: vi.fn(() => () => undefined),
    onWaggleEvent: vi.fn(() => () => undefined),
    onWaggleTurnEvent: vi.fn(() => () => undefined),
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

const SESSION = SessionId('session-1')
const FOLLOWS = Node.DOCUMENT_POSITION_FOLLOWING

/** The ask-user question, which docks where the request does. */
const QUESTION = {
  interactionId: 'select-1',
  sessionId: SESSION,
  runId: 'run-1',
  kind: 'select',
  source: 'pi-ui',
  createdAt: 1,
  title: 'Which branch?',
  choices: ['main', 'release'],
} satisfies AgentLoopInteraction

beforeEach(() => {
  useComposerStore.setState(useComposerStore.getInitialState())
  useQueuedMessageEditStore.setState({ edits: {} })
  useBranchSummaryStore.setState(useBranchSummaryStore.getInitialState())
  usePreferencesStore.setState({
    ...usePreferencesStore.getInitialState(),
    settings: { ...DEFAULT_SETTINGS, selectedModel: SupportedModelId('openai/gpt-5') },
    isLoaded: true,
  })
  queueMock.snapshot = {
    state: 'running',
    revision: 1,
    activeRunId: 'run-1',
    items: [queued('first'), queued('second')],
    waitingOnEdit: false,
  }
})

afterEach(() => {
  vi.restoreAllMocks()
})

/** The chat surface mid-run, with `interaction` and the branch summary choices docked. */
function renderWithQueue(interaction: AgentLoopInteraction) {
  useBranchSummaryStore.getState().openPrompt({
    sessionId: SESSION,
    projectPath: null,
    sourceNodeId: SessionNodeId('node-1'),
    restoreSelection: { branchId: null, nodeId: null },
    previousComposerText: '',
    draftComposerText: '',
  })
  const sections = createSections({ isLoading: true })
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={queryClient}>
      <ChatPanelContent sections={{ ...sections, agentInteractions: [{ ...interaction }] }} />
    </QueryClientProvider>,
  )
  return queryClient
}

it.each([
  ['a request', { ...REQUEST, sessionId: SESSION }, 'Allow action start?'],
  ['an ask-user question', QUESTION, 'Which branch?'],
])(
  'docks %s and the branch summary above the queue, and the queue last, on the composer',
  (_name, interaction, title) => {
    const queryClient = renderWithQueue(interaction)

    const dock = document.querySelector('[data-chat-dock]')
    const cards = dock?.firstElementChild
    const queue = cards?.lastElementChild
    const composer = screen.getByRole('textbox')
    // The dock holds its cards' block alone, and the queue's shell ends it.
    expect(dock?.childElementCount).toBe(1)
    expect(queue?.contains(screen.getByText('first message'))).toBe(true)
    // The composer is the first thing after the dock but the session setup, folded away and inert
    // mid-run: it shows only before the first message or once the worktree went.
    const composerBlock = dock?.nextElementSibling
    expect(composerBlock?.lastElementChild?.contains(composer)).toBe(true)
    const beforeComposer = [...(composerBlock?.children ?? [])].slice(0, -1)
    expect(beforeComposer.map((element) => element.getAttribute('aria-label'))).toEqual([
      'Session setup',
    ])
    expect(beforeComposer.every((element) => element.hasAttribute('inert'))).toBe(true)
    // In the page as on screen: what asks the user something, then the queue, then the composer.
    const order = [
      screen.getByRole('button', { name: 'Summarize' }),
      screen.getByText(title),
      screen.getByText('first message'),
      composer,
    ]
    for (const [index, element] of order.slice(1).entries()) {
      expect(order[index]?.compareDocumentPosition(element)).toBe(FOLLOWS)
    }
    queryClient.clear()
  },
)
