import type { AgentSendPayload, AgentSendReport } from '@shared/types/agent'
import { SessionId, SupportedModelId } from '@shared/types/brand'
import type { ParallelWaggleOutcome } from '@shared/types/parallel-waggle'
import type { SessionTargetedControlMutationRequest } from '@shared/types/session-control'
import type { WaggleConfig } from '@shared/types/waggle'
import { fromAny } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useComposerStore } from '@/features/composer/state'
import { useWaggleStore } from '@/features/waggle/state'
import { useBackgroundRunStore } from '../../state/background-run-store'
import { useChatStore } from '../../state/chat-store'
import { useOptimisticUserMessageStore } from '../../state/optimistic-user-message-store'

const { apiMock } = vi.hoisted(() => ({
  apiMock: {
    cancelAgent: vi.fn(async () => undefined),
    sendMessage: vi.fn<
      (
        _sessionId: SessionId,
        _payload: AgentSendPayload,
        _model: SupportedModelId,
      ) => Promise<AgentSendReport>
    >(async (_sessionId: SessionId, _payload: AgentSendPayload, _model: SupportedModelId) => ({
      outcome: 'delivered',
    })),
    sendWaggleMessage: vi.fn<
      (
        _sessionId: SessionId,
        _payload: AgentSendPayload,
        _model: SupportedModelId,
        _config: WaggleConfig,
      ) => Promise<AgentSendReport>
    >(
      async (
        _sessionId: SessionId,
        _payload: AgentSendPayload,
        _model: SupportedModelId,
        _config: WaggleConfig,
      ) => ({ outcome: 'delivered' }),
    ),
    retryParallelWaggleAttempt: vi.fn<
      (command: { sessionId: SessionId }) => Promise<ParallelWaggleOutcome>
    >(async () => ({ status: 'applied', group: null, createdMemberIds: [] })),
    mutateSessionControl: vi.fn(async (request: SessionTargetedControlMutationRequest) => ({
      contractVersion: 2 as const,
      requestId: request.requestId,
      idempotencyKey: request.idempotencyKey,
      replayed: false,
      outcome: {
        operation: 'handoff' as const,
        effect: 'session-handed-off' as const,
        sessionId: request.command.sessionId,
        workspaceId: 'workspace-local',
        workspaceMode: 'local' as const,
        stateRevision: 2,
      },
    })),
  },
}))

vi.mock('@/shared/lib/ipc', () => ({ api: apiMock }))

const { cancelFirstSend, retryFirstSend } = await import('../worktree-launch-recovery')

const SESSION_ID = SessionId('session-recovery')
const OTHER_SESSION_ID = SessionId('session-other')
const SESSION_DRAFT_KEY = 'project:/tmp:session:session-recovery:main'
const OTHER_DRAFT_KEY = 'project:/tmp:session:session-other:main'
const MODEL = SupportedModelId('openai/gpt-5')
const PAYLOAD = {
  text: 'Keep this exact prompt',
  thinkingLevel: 'medium' as const,
  attachments: [
    {
      id: 'attachment-1',
      kind: 'text' as const,
      name: 'notes.txt',
      path: '/tmp/notes.txt',
      mimeType: 'text/plain',
      sizeBytes: 5,
      extractedText: 'notes',
    },
  ],
}
const WAGGLE_CONFIG: WaggleConfig = {
  mode: 'sequential',
  agents: [
    {
      label: 'Reviewer',
      model: MODEL,
      roleDescription: 'Reviews the work',
      color: 'blue',
    },
    {
      label: 'Critic',
      model: MODEL,
      roleDescription: 'Challenges the work',
      color: 'amber',
    },
  ],
  stop: { stopEarlyOnAgreement: true, maxTurns: 2 },
}

describe('worktree launch recovery', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useBackgroundRunStore.setState({
      worktreeLaunchBySessionId: new Map(),
      firstSendRecoveryBySessionId: new Map(),
      renderSnapshotsBySessionId: new Map(),
    })
    useOptimisticUserMessageStore.setState({ messagesBySessionId: new Map() })
    useComposerStore.getState().reset()
    useComposerStore.getState().setActiveDraftContextKey(SESSION_DRAFT_KEY)
    useChatStore.setState({ activeSessionId: SESSION_ID })
    useWaggleStore.getState().reset()
    useBackgroundRunStore.getState().setWorktreeLaunch(SESSION_ID, {
      status: 'failed',
      stage: 'checking-out-files',
      startedAt: 1,
      updatedAt: 2,
      details: ['Checkout failed'],
      errorMessage: 'Checkout failed',
    })
    useBackgroundRunStore.getState().setFirstSendRecovery(SESSION_ID, {
      payload: PAYLOAD,
      waggleConfig: null,
      model: MODEL,
    })
  })

  it('switches to local mode and retries the exact retained first-send payload once', async () => {
    apiMock.sendMessage.mockImplementationOnce(async () => {
      expect(useBackgroundRunStore.getState().getWorktreeLaunch(SESSION_ID)).toMatchObject({
        status: 'failed',
      })
      return { outcome: 'delivered' }
    })

    await retryFirstSend(SESSION_ID, true)

    expect(apiMock.cancelAgent).toHaveBeenCalledWith(SESSION_ID)
    expect(apiMock.mutateSessionControl).toHaveBeenCalledWith(
      expect.objectContaining({
        contractVersion: 2,
        command: {
          operation: 'handoff',
          sessionId: SESSION_ID,
          workspace: { mode: 'local' },
        },
      }),
    )
    expect(apiMock.sendMessage).toHaveBeenCalledOnce()
    expect(apiMock.sendMessage.mock.calls[0]?.[1]).toEqual(PAYLOAD)
    expect(apiMock.sendMessage.mock.calls[0]?.[2]).toBe(MODEL)
    expect(useBackgroundRunStore.getState().firstSendRecoveryBySessionId.get(SESSION_ID)).toEqual({
      payload: PAYLOAD,
      waggleConfig: null,
      model: MODEL,
    })
    expect(useBackgroundRunStore.getState().getWorktreeLaunch(SESSION_ID)).toBeNull()
  })

  /*
   * A refused move to the current checkout said only "Session handoff was rejected: <code>" in the
   * launch row. The row now says why, in the Session Host's words.
   */
  it('says why the Session Host refused to work locally, and sends nothing', async () => {
    const message = 'Target Workspace became dirty before the handoff state was applied.'
    apiMock.mutateSessionControl.mockImplementationOnce(async (request) =>
      fromAny({
        contractVersion: 2,
        requestId: request.requestId,
        idempotencyKey: request.idempotencyKey,
        replayed: false,
        outcome: {
          operation: 'handoff',
          effect: 'rejected',
          sessionId: request.command.sessionId,
          code: 'workspace_target_transfer_failed',
          kind: 'internal',
          message,
        },
      }),
    )

    await expect(retryFirstSend(SESSION_ID, true)).rejects.toThrow(
      `Could not move this Session to the current checkout: ${message}`,
    )
    expect(apiMock.sendMessage).not.toHaveBeenCalled()
  })

  it('cancels the run, removes the optimistic turn, and restores text and attachments', async () => {
    useOptimisticUserMessageStore.getState().add(SESSION_ID, {
      id: 'optimistic-user',
      role: 'user',
      parts: [{ type: 'text', content: PAYLOAD.text }],
    })

    await cancelFirstSend(SESSION_ID)

    expect(apiMock.cancelAgent).toHaveBeenCalledWith(SESSION_ID)
    expect(useOptimisticUserMessageStore.getState().messagesBySessionId.has(SESSION_ID)).toBe(false)
    expect(useComposerStore.getState().input).toBe(PAYLOAD.text)
    expect(useComposerStore.getState().attachments).toEqual(PAYLOAD.attachments)
  })

  it('stops a Waggle collaboration when a retry is refused', async () => {
    useBackgroundRunStore.getState().setFirstSendRecovery(SESSION_ID, {
      payload: PAYLOAD,
      waggleConfig: WAGGLE_CONFIG,
      model: MODEL,
    })
    apiMock.sendWaggleMessage.mockResolvedValueOnce({ outcome: 'refused' })

    await retryFirstSend(SESSION_ID)

    expect(useWaggleStore.getState().status).toBe('stopped')
    expect(useBackgroundRunStore.getState().firstSendRecoveryBySessionId.has(SESSION_ID)).toBe(true)
    expect(useBackgroundRunStore.getState().getWorktreeLaunch(SESSION_ID)).toMatchObject({
      status: 'failed',
      errorMessage: 'The first message was not delivered. Try again or work locally.',
    })
  })

  it('stops a Waggle collaboration when retry transport throws', async () => {
    useBackgroundRunStore.getState().setFirstSendRecovery(SESSION_ID, {
      payload: PAYLOAD,
      waggleConfig: WAGGLE_CONFIG,
      model: MODEL,
    })
    // QA round 21: the card showed Electron's transport words in front of the Host's reason.
    apiMock.sendWaggleMessage.mockRejectedValueOnce(
      new Error(
        "Error invoking remote method 'agent:send-waggle-message': LocalSessionClientProtocolError: IPC disconnected",
      ),
    )

    await expect(retryFirstSend(SESSION_ID)).rejects.toThrow('IPC disconnected')

    expect(useWaggleStore.getState().status).toBe('stopped')
    expect(useBackgroundRunStore.getState().firstSendRecoveryBySessionId.has(SESSION_ID)).toBe(true)
    expect(useBackgroundRunStore.getState().getWorktreeLaunch(SESSION_ID)).toMatchObject({
      status: 'failed',
      errorMessage: 'IPC disconnected',
    })
  })

  it('restores a cancelled prompt to its originating draft without overwriting another session', async () => {
    apiMock.cancelAgent.mockImplementationOnce(async () => {
      useChatStore.setState({ activeSessionId: OTHER_SESSION_ID })
      useComposerStore.getState().switchScopedDraftContext(OTHER_DRAFT_KEY, {
        input: 'Other session draft',
        attachments: [],
      })
    })

    await cancelFirstSend(SESSION_ID)

    expect(useComposerStore.getState().input).toBe('Other session draft')
    expect(useComposerStore.getState().getScopedDraft(SESSION_DRAFT_KEY)).toMatchObject({
      input: PAYLOAD.text,
      attachments: PAYLOAD.attachments,
    })
  })

  // ADR 0100: the Host launched a Parallel Waggle Attempt, so the window holds no prompt to resend.
  describe('a launch the Host made, with no prompt held by the window', () => {
    beforeEach(() => {
      useBackgroundRunStore.getState().setFirstSendRecovery(SESSION_ID, null)
    })

    it('asks the Host to send the prompt again, and drops the stopped card', async () => {
      await retryFirstSend(SESSION_ID)

      expect(apiMock.retryParallelWaggleAttempt).toHaveBeenCalledWith({ sessionId: SESSION_ID })
      expect(apiMock.sendMessage).not.toHaveBeenCalled()
      expect(useBackgroundRunStore.getState().getWorktreeLaunch(SESSION_ID)).toBeNull()
    })

    it('keeps the card and says why when the Host will not start it again', async () => {
      apiMock.retryParallelWaggleAttempt.mockResolvedValueOnce({
        status: 'refused',
        code: 'member-not-retryable',
        message: 'Only an Attempt whose run failed before its prompt was sent can start again.',
      })

      await expect(retryFirstSend(SESSION_ID)).rejects.toThrow('failed before its prompt was sent')
      expect(useBackgroundRunStore.getState().getWorktreeLaunch(SESSION_ID)).toMatchObject({
        status: 'failed',
      })
    })

    it('leaves a Session that is no Attempt as it was', async () => {
      apiMock.retryParallelWaggleAttempt.mockResolvedValueOnce({
        status: 'refused',
        code: 'member-not-found',
        message: 'That Session is not in a group.',
      })

      await expect(retryFirstSend(SESSION_ID)).resolves.toBeUndefined()
      expect(useBackgroundRunStore.getState().getWorktreeLaunch(SESSION_ID)).toMatchObject({
        status: 'failed',
      })
    })

    it('does not ask the Host when the person chose to work locally', async () => {
      await retryFirstSend(SESSION_ID, true)

      expect(apiMock.retryParallelWaggleAttempt).not.toHaveBeenCalled()
    })
  })
})
