import type { AgentSendPayload } from '@shared/types/agent'
import { SessionId, SupportedModelId, WagglePresetId } from '@shared/types/brand'
import type { IpcEventChannelMap } from '@shared/types/ipc-events'
import type { WaggleConfig, WagglePreset } from '@shared/types/waggle'
import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useAgentLoopEventStore } from '../../state/agent-loop-event-store'
import { useBackgroundRunStore } from '../../state/background-run-store'
import { useBranchSummaryStore } from '../../state/branch-summary-store'
import { useChatStore } from '../../state/chat-store'
import { useBackgroundRunMonitor } from '../useBackgroundRunMonitor'
import { useChatSendWorkflow } from '../useChatSendWorkflow'
import {
  sendWorkflowParams as baseSendWorkflowParams,
  type SendWorkflowParams,
} from './send-workflow-params'

type AgentEventPayload = IpcEventChannelMap['agent:event']['payload']
type RunCompletedPayload = IpcEventChannelMap['agent:run-completed']['payload']
type AgentEventHandler = (payload: AgentEventPayload) => void
type RunCompletedHandler = (payload: RunCompletedPayload) => void

const apiMock = vi.hoisted(() => {
  let agentEventHandler: AgentEventHandler | null = null
  let runCompletedHandler: RunCompletedHandler | null = null
  const agentEventUnsubscribe = vi.fn()
  const runCompletedUnsubscribe = vi.fn()
  return {
    agentEventUnsubscribe,
    runCompletedUnsubscribe,
    getAgentEventHandler: () => agentEventHandler,
    getRunCompletedHandler: () => runCompletedHandler,
    listActiveRuns: vi.fn(),
    getBackgroundRun: vi.fn(),
    compactSession: vi.fn(),
    cancelWaggle: vi.fn(),
    cloneSessionToNew: vi.fn(),
    forkSessionToNew: vi.fn(),
    onAgentEvent: vi.fn((handler: AgentEventHandler) => {
      agentEventHandler = handler
      return agentEventUnsubscribe
    }),
    onRunCompleted: vi.fn((handler: RunCompletedHandler) => {
      runCompletedHandler = handler
      return runCompletedUnsubscribe
    }),
  }
})

vi.mock('@/shared/lib/ipc', () => ({
  api: {
    cancelWaggle: apiMock.cancelWaggle,
    cloneSessionToNew: apiMock.cloneSessionToNew,
    compactSession: apiMock.compactSession,
    forkSessionToNew: apiMock.forkSessionToNew,
    listActiveRuns: apiMock.listActiveRuns,
    getBackgroundRun: apiMock.getBackgroundRun,
    onAgentEvent: apiMock.onAgentEvent,
    onRunCompleted: apiMock.onRunCompleted,
  },
}))

const SESSION_ID = SessionId('session-1')
const MODEL = SupportedModelId('openai/gpt-5.5')

function requireAgentEventHandler() {
  const handler = apiMock.getAgentEventHandler()
  if (!handler) throw new Error('Expected agent event handler')
  return handler
}

function requireRunCompletedHandler() {
  const handler = apiMock.getRunCompletedHandler()
  if (!handler) throw new Error('Expected run-completed handler')
  return handler
}

function emitAgentEvent(event: AgentEventPayload['event']) {
  requireAgentEventHandler()({ sessionId: SESSION_ID, event })
}

function payload(text: string) {
  const result: AgentSendPayload = { text, attachments: [] }
  return result
}

function waggleConfig() {
  return {
    mode: 'sequential',
    agents: [
      {
        label: 'Architect',
        model: MODEL,
        roleDescription: 'Designs the solution',
        color: 'blue',
      },
      {
        label: 'Reviewer',
        model: SupportedModelId('anthropic/claude-sonnet-4'),
        roleDescription: 'Reviews the solution',
        color: 'amber',
      },
    ],
    stop: { stopEarlyOnAgreement: true, maxTurns: 4 },
  } satisfies WaggleConfig
}

function wagglePreset() {
  return {
    id: WagglePresetId('review'),
    name: 'Review',
    description: 'Review changes',
    config: waggleConfig(),
    isBuiltIn: false,
    createdAt: 1,
    updatedAt: 1,
  } satisfies WagglePreset
}

function wagglePayload(text: string) {
  const preset = wagglePreset()
  return {
    ...payload(text),
    waggle: {
      presetId: preset.id,
      presetName: preset.name,
      source: 'user',
      config: preset.config,
    },
  } satisfies AgentSendPayload
}

function sendWorkflowParams(overrides: Partial<SendWorkflowParams> = {}) {
  return baseSendWorkflowParams({
    messages: [
      {
        id: 'persisted-user',
        role: 'user',
        parts: [{ type: 'text', content: 'Existing transcript' }],
        createdAt: new Date(1),
      },
    ],
    ...overrides,
  })
}

describe('chat orchestration hooks', () => {
  beforeEach(() => {
    apiMock.listActiveRuns.mockReset()
    apiMock.getBackgroundRun.mockReset().mockResolvedValue(null)
    apiMock.compactSession.mockReset()
    apiMock.cancelWaggle.mockReset()
    apiMock.cloneSessionToNew.mockReset()
    apiMock.forkSessionToNew.mockReset()
    apiMock.onAgentEvent.mockClear()
    apiMock.onRunCompleted.mockClear()
    apiMock.agentEventUnsubscribe.mockClear()
    apiMock.runCompletedUnsubscribe.mockClear()
    useBackgroundRunStore.setState({
      activeRunIds: new Set(),
      renderSnapshotsBySessionId: new Map(),
      worktreeLaunchBySessionId: new Map(),
      firstSendRecoveryBySessionId: new Map(),
    })
    useAgentLoopEventStore.setState({ sessionsById: new Map() })
    useBranchSummaryStore.getState().clearPrompt()
    useChatStore.setState({
      activeSessionId: null,
      sessionById: new Map(),
      sessions: [],
    })
  })

  it('tracks background run lifecycle events and clears snapshots after completion refresh', async () => {
    const refreshSession = vi.fn().mockResolvedValue(undefined)
    useChatStore.setState({ refreshSession })
    apiMock.listActiveRuns.mockResolvedValue([{ sessionId: SESSION_ID }])
    const { unmount } = renderHook(() => useBackgroundRunMonitor())

    await waitFor(() =>
      expect(useBackgroundRunStore.getState().hasActiveRun(SESSION_ID)).toBe(true),
    )
    useBackgroundRunStore.getState().setRunRenderMessages(SESSION_ID, [])

    emitAgentEvent({ type: 'agent_end', runId: 'run-1', reason: 'stop', timestamp: 0 })
    expect(useBackgroundRunStore.getState().hasActiveRun(SESSION_ID)).toBe(false)

    requireAgentEventHandler()({
      sessionId: SESSION_ID,
      event: {
        type: 'agent_interaction_request',
        timestamp: 1,
        interaction: {
          interactionId: 'persistent-error',
          sessionId: SESSION_ID,
          runId: 'run-1',
          kind: 'notify',
          source: 'pi-ui',
          createdAt: 1,
          level: 'error',
          message: 'Could not reach api.github.com',
        },
      },
    })
    expect(
      useAgentLoopEventStore.getState().sessionsById.get(SESSION_ID)?.interactionEvents,
    ).toHaveLength(1)

    requireRunCompletedHandler()({ sessionId: SESSION_ID })
    await waitFor(() => expect(refreshSession).toHaveBeenCalledWith(SESSION_ID))
    await waitFor(() =>
      expect(useBackgroundRunStore.getState().getRunRenderSnapshot(SESSION_ID)).toBeNull(),
    )

    unmount()
    expect(apiMock.agentEventUnsubscribe).toHaveBeenCalledOnce()
    expect(apiMock.runCompletedUnsubscribe).toHaveBeenCalledOnce()
  })

  it('handles compact commands without sending a chat payload', async () => {
    apiMock.compactSession.mockResolvedValue({
      status: 'compacted',
      result: { summary: 'summary', firstKeptEntryId: 'kept', tokensBefore: 42 },
    })
    const params = sendWorkflowParams()
    const { result } = renderHook(() => useChatSendWorkflow(params))

    await act(() => result.current.sendWithWaggle(payload('/compact retain decisions')))

    expect(apiMock.compactSession).toHaveBeenCalledWith(SESSION_ID, MODEL, 'retain decisions')
    expect(params.refreshSession).toHaveBeenCalledWith(SESSION_ID)
    expect(params.refreshSessionWorkspace).toHaveBeenCalledWith(SESSION_ID)
    expect(params.handleSend).not.toHaveBeenCalled()
    expect(useBackgroundRunStore.getState().getRunRenderSnapshot(SESSION_ID)?.messages).toEqual(
      params.messages,
    )
  })

  it('shows the Host reason when a /compact command is refused', async () => {
    apiMock.compactSession.mockRejectedValue(
      new Error(
        "Error invoking remote method 'agent:compact-session': Error: Wait for the current run to finish before compacting.",
      ),
    )
    const params = sendWorkflowParams()
    const { result } = renderHook(() => useChatSendWorkflow(params))

    await act(() => result.current.sendWithWaggle(payload('/compact')))

    expect(params.showToast).toHaveBeenCalledWith(
      'Wait for the current run to finish before compacting.',
    )
    expect(params.handleSend).not.toHaveBeenCalled()
  })

  it.each([
    { status: 'nothing-to-compact', message: 'Nothing to compact (session too small)' },
    { status: 'already-compacted', message: 'Already compacted' },
  ] as const)('says $message without refreshing the Session', async (outcome) => {
    apiMock.compactSession.mockResolvedValue(outcome)
    const params = sendWorkflowParams()
    const { result } = renderHook(() => useChatSendWorkflow(params))

    await act(() => result.current.sendWithWaggle(payload('/compact')))

    expect(params.showToast).toHaveBeenCalledWith(outcome.message)
    expect(params.refreshSession).not.toHaveBeenCalled()
    expect(params.handleSend).not.toHaveBeenCalled()
  })

  it('sends through Waggle when the one-shot payload includes a preset', async () => {
    const config = waggleConfig()
    const params = sendWorkflowParams()
    const { result } = renderHook(() => useChatSendWorkflow(params))

    await act(() => result.current.sendWithWaggle(wagglePayload('Review the refactor')))

    expect(params.branchSummary.materializeDraftBranchForSend).toHaveBeenCalledWith(null)
    expect(params.startWaggleCollaboration).toHaveBeenCalledWith(SESSION_ID, config)
    expect(params.handleSendWaggle).toHaveBeenCalledWith(
      wagglePayload('Review the refactor'),
      config,
    )
    expect(params.clearDraftBranchForSession).toHaveBeenCalledWith(SESSION_ID)
  })

  it('stops the pending Waggle state when an active-session send fails', async () => {
    const params = sendWorkflowParams({
      handleSendWaggle: vi.fn().mockRejectedValue(new Error('send failed')),
    })
    const { result } = renderHook(() => useChatSendWorkflow(params))

    await expect(
      act(() => result.current.sendWithWaggle(wagglePayload('Review the refactor'))),
    ).rejects.toThrow('send failed')

    expect(params.startWaggleCollaboration).toHaveBeenCalledOnce()
    expect(params.stopWaggleCollaboration).toHaveBeenCalledWith(SESSION_ID)
  })

  it('does not swallow first-message Waggle sends before a session exists', async () => {
    const config = waggleConfig()
    const params = sendWorkflowParams({ activeSessionId: null })
    const { result } = renderHook(() => useChatSendWorkflow(params))

    await act(() => result.current.sendWithWaggle(wagglePayload('Run the same prompt again')))

    expect(params.handleSendWaggle).toHaveBeenCalledWith(
      wagglePayload('Run the same prompt again'),
      config,
    )
    expect(params.startWaggleCollaboration).not.toHaveBeenCalled()
    expect(params.handleSend).not.toHaveBeenCalled()
  })

  it('cancels both Waggle collaboration and the active run when collaboration is running', () => {
    const params = sendWorkflowParams({ waggleStatus: 'running' })
    const { result } = renderHook(() => useChatSendWorkflow(params))

    act(() => result.current.cancelRun())

    expect(apiMock.cancelWaggle).toHaveBeenCalledWith(SESSION_ID)
    expect(params.stopWaggleCollaboration).toHaveBeenCalledOnce()
    expect(params.stop).toHaveBeenCalledOnce()
  })
})
