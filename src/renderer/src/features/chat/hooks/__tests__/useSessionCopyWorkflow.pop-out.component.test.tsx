import { SessionId, SupportedModelId } from '@shared/types/brand'
import type { UIMessage } from '@shared/types/chat-ui'
import type { SessionWorkspace } from '@shared/types/session'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render, renderHook, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { setComposerTextValue } from '@/features/chat/lib'
import { useBranchSummaryStore, useChatStore } from '@/features/chat/state'
import { useComposerStore } from '@/features/composer/state'
import { useProviderStore } from '@/features/providers/state'
import { installPopOutStoreGuard } from '@/features/session-pop-out/lib'
import { usePreferencesStore } from '@/features/settings/state'
import { ChatPanelContent } from '../../components/ChatPanel'
import { createSections } from '../../components/__tests__/ChatPanel.test-utils'
import { useSessionCopyWorkflow } from '../useSessionCopyWorkflow'
import { userNode } from './session-copy-workflow-fixtures'

const SESSION = SessionId('session-1')
const FORK = SessionId('session-fork')

const ipc = vi.hoisted(() => ({
  forkSessionToNew: vi.fn(),
  openInMainWindow: vi.fn(async () => undefined),
  getGitStatus: vi.fn(async () => null),
  listGitBranches: vi.fn(async () => ({ currentBranch: 'main', branches: [] })),
  checkSessionWorktree: vi.fn(async () => ({ exists: false })),
  onGitWorkingTreeChanged: vi.fn(() => () => undefined),
  prepareAttachments: vi.fn(async () => []),
  querySessionControl: vi.fn(async () => ({
    contractVersion: 2,
    requestId: 'queue-query',
    outcome: {
      operation: 'queue-list',
      sessionId: 'session-1',
      queueState: 'running',
      queueRevision: 0,
      activeRunId: null,
      items: [],
      omittedBodyCount: 0,
    },
  })),
  onWaggleEvent: vi.fn(() => () => undefined),
  onWaggleTurnEvent: vi.fn(() => () => undefined),
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi(ipc),
}))

const persisted = userNode('user-node', SESSION)
const workspace: SessionWorkspace = {
  tree: {
    session: {
      id: SESSION,
      title: 'Session',
      projectPath: '/repo',
      createdAt: 1,
      updatedAt: 1,
      lastActiveNodeId: persisted.id,
      lastActiveBranchId: null,
    },
    nodes: [persisted],
    branches: [],
    branchStates: [],
    uiState: null,
  },
  activeBranchId: null,
  activeNodeId: persisted.id,
  transcriptPath: [{ node: persisted, branchId: null, isActive: true }],
}
const sentMessage: UIMessage = {
  id: 'user-node',
  role: 'user',
  parts: [{ type: 'text', content: 'Retry me' }],
  metadata: { sessionNodeId: 'user-node', sessionNodeCreatedOrder: 4 },
}

let removeGuard: () => void = () => undefined

beforeEach(() => {
  useBranchSummaryStore.setState(useBranchSummaryStore.getInitialState())
  useComposerStore.setState(useComposerStore.getInitialState())
  usePreferencesStore.setState({
    ...usePreferencesStore.getInitialState(),
    settings: {
      ...DEFAULT_SETTINGS,
      projectPath: '/repo',
      selectedModel: SupportedModelId('openai/gpt-5.5'),
    },
    isLoaded: true,
  })
  useProviderStore.setState({ ...useProviderStore.getInitialState(), providerModels: [] })
  useChatStore.setState({ activeSessionId: SESSION, draftSession: null })
  ipc.openInMainWindow.mockClear()
  ipc.forkSessionToNew.mockResolvedValue({
    cancelled: false,
    editorText: 'Retry me',
    session: {
      id: FORK,
      title: 'Session',
      projectPath: '/repo',
      messages: [],
      createdAt: 2,
      updatedAt: 2,
    },
  })
  // This window is the pop-out of SESSION.
  removeGuard = installPopOutStoreGuard(SESSION)
})

afterEach(() => removeGuard())

// The fork opens in the main window with its text, and the pop-out's own composer keeps its draft
// and stays usable.
it('opens a fork made in the pop-out in the main window, and leaves the pop-out composer as it was', async () => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ChatPanelContent sections={createSections({ activeSessionId: SESSION })} />
    </QueryClientProvider>,
  )
  act(() => setComposerTextValue('my own draft'))
  const visibleKey = useComposerStore.getState().activeDraftContextKey
  const navigate = vi.fn()
  const { result } = renderHook(() =>
    useSessionCopyWorkflow({
      activeSessionId: SESSION,
      activeWorkspace: workspace,
      messages: [sentMessage],
      draftBranchSourceNodeId: null,
      model: SupportedModelId('openai/gpt-5.5'),
      navigate,
      setActiveSession: (id) => useChatStore.getState().setActiveSession(id),
      loadSessions: vi.fn().mockResolvedValue(undefined),
      refreshSession: vi.fn().mockResolvedValue(undefined),
      refreshSessionWorkspace: vi.fn().mockResolvedValue(undefined),
      showToast: vi.fn(),
    }),
  )

  await act(() => result.current.forkMessageToNewSession('user-node'))

  expect(ipc.openInMainWindow).toHaveBeenCalledExactlyOnceWith({
    kind: 'open-session',
    sessionId: FORK,
    search: '',
    draftText: 'Retry me',
  })
  expect(navigate).not.toHaveBeenCalled()
  expect(useChatStore.getState().activeSessionId).toBe(SESSION)
  expect(useComposerStore.getState()).toMatchObject({
    activeDraftContextKey: visibleKey,
    input: 'my own draft',
  })
  expect(useComposerStore.getState().scopedDrafts[`session:${FORK}:pending`]).toBeUndefined()
  expect(screen.queryByText('Loading session draft…')).toBeNull()
  const editor = screen.getByRole('textbox')
  expect(editor).toHaveTextContent('my own draft')
  expect(editor).toHaveAttribute('contenteditable', 'true')
})
