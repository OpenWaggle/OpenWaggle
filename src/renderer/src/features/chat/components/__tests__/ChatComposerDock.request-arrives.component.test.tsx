import type { AgentLoopInteraction } from '@shared/types/agent-loop-interaction'
import { SessionId, SupportedModelId } from '@shared/types/brand'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Profiler } from 'react'
import {
  $getRoot,
  $getSelection,
  $isRangeSelection,
  getNearestEditorFromDOMNode,
  SKIP_SCROLL_INTO_VIEW_TAG,
} from 'lexical'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { SessionFollowUpQueueSnapshot } from '@/features/chat/hooks'
import { useComposerStore, useQueuedMessageEditStore } from '@/features/composer/state'
import { usePreferencesStore } from '@/features/settings/state'
import {
  deliveringResizeObserver,
  forgetResizeObservers,
} from '@/test-utils/delivering-resize-observer'
import { ChatPanelContent } from '../ChatPanel'
import { createSections } from './ChatPanel.test-utils'
import { queued, REQUEST } from './request-and-queue-dock.test-support'
import { nextFrame } from '@/test-utils/next-frame'

/*
 * A request arrives opened in every chat, a short one too: its heading, question and decisions show
 * without a click. It used to arrive in a short chat as one line with Review, which the maintainer
 * saw in a 420 x 400 pop-out and replaced. It appears where the composer's user may be typing, so
 * it leaves focus and the draft where they are, as in the main window, and in a short chat it folds
 * an opened queue to its line, one card open at a time.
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
/** The smallest pop-out, 420 x 400 at 16px a rem: narrow and short. */
const WIDTH = 420
const HEIGHT = 400

beforeEach(() => {
  useComposerStore.setState(useComposerStore.getInitialState())
  useQueuedMessageEditStore.setState({ edits: {} })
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
  document.documentElement.style.fontSize = '16px'
  vi.stubGlobal('ResizeObserver', deliveringResizeObserver(HEIGHT))
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function width(
    this: HTMLElement,
  ) {
    return this.hasAttribute('data-chat-panel-main') ? WIDTH : 0
  })
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function height(
    this: HTMLElement,
  ) {
    return this.hasAttribute('data-chat-panel-main') ? HEIGHT : 0
  })
})

afterEach(() => {
  commits.recording = false
  commits.opened = []
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  forgetResizeObservers()
})

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })

/** Whether the dock shows a card opened: the request's decisions or the queue's messages. */
function cardOpened() {
  const request = screen.queryByRole('button', { name: 'Allow once' })
  return request !== null || screen.queryAllByRole('listitem').length > 0
}

/** What each commit left in the DOM, once a test starts recording. */
const commits: { recording: boolean; opened: boolean[] } = { recording: false, opened: [] }

function panel(interactions: readonly AgentLoopInteraction[]) {
  const sections = createSections({ isLoading: true })
  return (
    <Profiler
      id="chat"
      onRender={() => {
        if (commits.recording) commits.opened.push(cardOpened())
      }}
    >
      <QueryClientProvider client={queryClient}>
        <ChatPanelContent sections={{ ...sections, agentInteractions: [...interactions] }} />
      </QueryClientProvider>
    </Profiler>
  )
}

/** The short chat mid-run with no request yet, measured as the browser does in its first frame. */
async function renderShortChat() {
  const view = render(panel([]))
  await act(nextFrame)
  expect(document.querySelector('[data-chat-short]')).not.toBeNull()
  return (interactions: readonly AgentLoopInteraction[]) => view.rerender(panel(interactions))
}

const request = { ...REQUEST, sessionId: SESSION }

/** Types `text` at the composer's caret, as a key press does: jsdom sends Lexical no input. */
function typeAtCaret(composer: HTMLElement, text: string) {
  const editor = getNearestEditorFromDOMNode(composer)
  if (!editor) throw new Error('no composer editor')
  act(() =>
    editor.update(
      () => {
        const selection = $getSelection()
        if (!$isRangeSelection(selection)) throw new Error('no caret in the composer')
        selection.insertText(text)
      },
      { discrete: true, tag: SKIP_SCROLL_INTO_VIEW_TAG },
    ),
  )
}

it('arrives opened in a short chat, leaving focus, the draft and its caret where the user was typing', async () => {
  const arrive = await renderShortChat()
  const composer = screen.getByRole('textbox', { name: 'Message input' })
  const editor = getNearestEditorFromDOMNode(composer)
  if (!editor) throw new Error('no composer editor')
  act(() => {
    composer.focus()
    editor.update(() => $getRoot().selectEnd(), { discrete: true, tag: SKIP_SCROLL_INTO_VIEW_TAG })
  })
  typeAtCaret(composer, 'Hello wor')
  await waitFor(() => expect(useComposerStore.getState().input).toBe('Hello wor'))

  arrive([request])
  await act(nextFrame)

  expect(screen.getByRole('button', { name: 'Allow once' })).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Review' })).toBeNull()
  expect(composer).toHaveFocus()
  typeAtCaret(composer, 'ld')
  await waitFor(() => expect(useComposerStore.getState().input).toBe('Hello world'))
  queryClient.clear()
})

it('folds an opened queue to its line as it arrives in a short chat, and folds to its own line as the user opens the queue', async () => {
  const arrive = await renderShortChat()
  fireEvent.click(screen.getByRole('button', { name: 'Show queued messages' }))
  expect(screen.getAllByRole('listitem')).toHaveLength(2)

  arrive([request])

  expect(screen.getByRole('button', { name: 'Allow once' })).toBeInTheDocument()
  expect(screen.queryAllByRole('listitem')).toHaveLength(0)
  expect(screen.getByRole('button', { name: 'Show queued messages' })).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Show queued messages' }))
  expect(screen.getAllByRole('listitem')).toHaveLength(2)
  expect(screen.queryByRole('button', { name: 'Allow once' })).toBeNull()
  expect(screen.getByRole('button', { name: 'Review' })).toBeInTheDocument()
  queryClient.clear()
})

/*
 * Found in a 420 x 400 pop-out: hiding a request that arrived over an opened queue folded it in one
 * commit and opened the queue in the next. A layout read between them saw the dock with both cards
 * folded, the transcript grew for that moment, and the browser clamped its scroll to an end the
 * queue then moved: the transcript stopped following its end, 120px above it.
 */
it('opens the card shown next in the commit that folds the one before, in a short chat', async () => {
  const arrive = await renderShortChat()
  fireEvent.click(screen.getByRole('button', { name: 'Show queued messages' }))
  arrive([request])
  commits.recording = true

  fireEvent.click(screen.getByRole('button', { name: 'Hide request' }))
  expect(screen.getAllByRole('listitem')).toHaveLength(2)
  fireEvent.click(screen.getByRole('button', { name: 'Review' }))
  expect(screen.getByRole('button', { name: 'Allow once' })).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Show queued messages' }))
  expect(screen.getAllByRole('listitem')).toHaveLength(2)

  expect(commits.opened.length).toBeGreaterThan(0)
  expect(commits.opened.every(Boolean)).toBe(true)
  queryClient.clear()
})
