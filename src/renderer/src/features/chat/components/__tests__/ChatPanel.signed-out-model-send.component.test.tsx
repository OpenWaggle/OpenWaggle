import { SessionBranchId, SessionId, SupportedModelId } from '@shared/types/brand'
import type { SessionWorkspace } from '@shared/types/session'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useBranchSummaryStore } from '@/features/chat/state/branch-summary-store'
import { useComposerStore } from '@/features/composer/state'
import { useProviderStore } from '@/features/providers/state'
import { useSessionStore } from '@/features/sessions/state'
import { usePreferencesStore } from '@/features/settings/state'
import {
  SIGN_IN_SENTENCE,
  SIGNED_OUT_MODEL,
  signAnthropicOut,
} from '../../hooks/__tests__/signed-out-model.test-fixtures'
import { createAgentRunControls } from '../../hooks/useAgentChat.run-controls'
import { ChatPanelContent } from '../ChatPanel'
import { createSections } from './ChatPanel.test-utils'

const sent = vi.hoisted(() => ({ sendMessage: vi.fn(), sendWaggleMessage: vi.fn() }))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    activateSessionResourceOwner: vi.fn(),
    sendMessage: sent.sendMessage,
    sendWaggleMessage: sent.sendWaggleMessage,
    getSettings: vi.fn().mockResolvedValue({}),
    updateSettings: vi.fn().mockResolvedValue({ ok: true }),
    getProviderModels: vi.fn().mockResolvedValue([]),
    getGitStatus: vi.fn().mockResolvedValue(null),
    listGitBranches: vi.fn().mockResolvedValue({ currentBranch: 'main', branches: [] }),
    listChangeRequests: vi.fn().mockResolvedValue({ ok: true, changeRequests: [] }),
    checkSessionWorktree: vi.fn().mockResolvedValue({ exists: false }),
    onGitWorkingTreeChanged: vi.fn(() => () => undefined),
    createGitWorktree: vi.fn().mockResolvedValue({ ok: true, message: 'Created' }),
    checkoutGitBranch: vi.fn().mockResolvedValue({ ok: true, message: 'Checked out' }),
    prepareAttachments: vi.fn().mockResolvedValue([]),
    querySessionControl: vi.fn().mockResolvedValue({
      contractVersion: 2,
      requestId: 'queue-query',
      outcome: {
        operation: 'queue-list',
        sessionId: SessionId('session-1'),
        queueState: 'running',
        queueRevision: 0,
        activeRunId: null,
        items: [],
        omittedBodyCount: 0,
      },
    }),
    onWaggleEvent: vi.fn(() => () => undefined),
    onWaggleTurnEvent: vi.fn(() => () => undefined),
  }),
}))

function renderSections(sections = createSections()) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <ChatPanelContent sections={sections} />
    </QueryClientProvider>,
  )
}

const SESSION_ID = SessionId('session-1')
const BRANCH_ID = SessionBranchId('session-1:main')
const DRAFT = 'Rename the handler and update its callers'

/** The Session's send as the chat panel makes it, on the model whose provider is signed out. */
function sessionSend() {
  const shown = { setError: vi.fn(), addOptimisticUserMessage: vi.fn() }
  const controls = createAgentRunControls(
    fromPartial({
      sessionId: SESSION_ID,
      isFirstMessage: true,
      model: SIGNED_OUT_MODEL,
      refs: fromPartial({ sessionRef: { current: null }, currentSessionIdRef: { current: null } }),
      ...shown,
    }),
  )
  return { controls, shown }
}

/*
 * QA round 22 (D22-3), from the composer the chat renders: the text a person typed left the
 * composer and the transcript and did not come back, and the reason was hidden under the details
 * of "Something went wrong". The window refused the send by returning, which read as a send that
 * went.
 */
describe('ChatPanel send on a model whose provider is signed out', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useBranchSummaryStore.setState(useBranchSummaryStore.getInitialState())
    useComposerStore.setState(useComposerStore.getInitialState())
    useSessionStore.setState({ activeWorkspace: null, draftBranch: null })
    usePreferencesStore.setState({
      ...usePreferencesStore.getInitialState(),
      settings: {
        ...DEFAULT_SETTINGS,
        projectPath: '/test/project',
        selectedModel: SupportedModelId('openai/gpt-5'),
      },
      isLoaded: true,
    })
    signAnthropicOut()
    return () => useProviderStore.setState(useProviderStore.getInitialState())
  })

  it('puts the text back in the composer and says why in a toast, with nothing sent', async () => {
    Range.prototype.getBoundingClientRect = () => new DOMRect()
    const { controls, shown } = sessionSend()
    const onToast = vi.fn()
    const draftKey = `project:/test/project:session:${SESSION_ID}:branch:${BRANCH_ID}`
    useComposerStore.getState().saveScopedDraft(draftKey, { input: DRAFT, attachments: [] })
    renderSections(
      createSections(
        {},
        { onToast, onSendWithWaggle: (payload) => controls.sendUserPayload(payload, null) },
      ),
    )
    act(() => {
      useSessionStore.getState().setActiveWorkspace(
        fromPartial<SessionWorkspace>({
          tree: { session: { id: SESSION_ID, projectPath: '/test/project' } },
          activeBranchId: BRANCH_ID,
          activeNodeId: null,
        }),
      )
    })
    const send = screen.getByRole('button', { name: 'Send message' })
    await waitFor(() => expect(send).toBeEnabled())

    fireEvent.click(send)

    await waitFor(() =>
      expect(onToast).toHaveBeenCalledExactlyOnceWith(
        `Not sent: ${SIGN_IN_SENTENCE} Your message is back in the composer.`,
      ),
    )
    expect(useComposerStore.getState().input).toBe(DRAFT)
    expect(sent.sendMessage).not.toHaveBeenCalled()
    expect(shown.addOptimisticUserMessage).not.toHaveBeenCalled()
    // No error of the Session's: that one showed as "Something went wrong".
    expect(shown.setError).not.toHaveBeenCalled()
  })
})
