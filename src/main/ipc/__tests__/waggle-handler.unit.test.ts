import { SessionId, SupportedModelId } from '@shared/types/brand'
import { fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const {
  executeWaggleRunMock,
  acquireSessionHostRunLeaseMock,
  isGuiAttachedToRemoteSessionHostMock,
  publishSessionHostEventMock,
  settleExternalSessionRunMock,
  activatePreparedExternalSessionRunMock,
  prepareExternalSessionRunReplacementMock,
  dispatchLocalSessionCommandMock,
  attachmentResolveMock,
  attachmentCleanupMock,
  journalClaimMock,
  journalCompleteMock,
  typedHandleMock,
  typedOnMock,
} = vi.hoisted(() => ({
  executeWaggleRunMock: vi.fn(),
  acquireSessionHostRunLeaseMock: vi.fn(),
  isGuiAttachedToRemoteSessionHostMock: vi.fn(() => false),
  publishSessionHostEventMock: vi.fn(),
  settleExternalSessionRunMock: vi.fn(),
  activatePreparedExternalSessionRunMock: vi.fn(),
  prepareExternalSessionRunReplacementMock: vi.fn(),
  dispatchLocalSessionCommandMock: vi.fn(),
  attachmentResolveMock: vi.fn(),
  attachmentCleanupMock: vi.fn(),
  journalClaimMock: vi.fn(),
  journalCompleteMock: vi.fn(),
  typedHandleMock: vi.fn(),
  typedOnMock: vi.fn(),
}))

vi.mock('../typed-ipc', () => ({
  typedHandle: typedHandleMock,
  typedOn: typedOnMock,
}))

vi.mock('../../application/waggle-run-service', () => ({
  executeWaggleRun: executeWaggleRunMock,
}))

vi.mock('../../application/local-session-command-dispatcher', () => ({
  dispatchLocalSessionCommand: dispatchLocalSessionCommandMock,
}))
vi.mock('../../application/gui-session-command', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../application/gui-session-command')>()),
  dispatchGuiSessionCommand: dispatchLocalSessionCommandMock,
}))

vi.mock('../../application/session-external-run-coordinator', () => ({
  activatePreparedExternalSessionRun: activatePreparedExternalSessionRunMock,
  prepareExternalSessionRunReplacement: prepareExternalSessionRunReplacementMock,
  settleExternalSessionRun: settleExternalSessionRunMock,
}))

vi.mock('../../application/session-host-run-admission', () => ({
  acquireSessionHostRunLease: acquireSessionHostRunLeaseMock,
}))

vi.mock('../../application/session-control-run-coordinator', () => ({
  coordinateSessionRuns: vi.fn(() => Effect.void),
}))

vi.mock('../../application/session-run-coordinator-supervision', () => ({
  forkSupervisedSessionRuns: vi.fn(() => Effect.void),
}))

vi.mock('../../session-host/gui-session-host-state', () => ({
  isGuiAttachedToRemoteSessionHost: isGuiAttachedToRemoteSessionHostMock,
}))

vi.mock('../../session-host/session-host-events', () => ({
  publishSessionHostEvent: publishSessionHostEventMock,
  tryGetSessionHostEventRuntime: vi.fn(() => null),
}))

import {
  acquireSessionRemovalFence,
  cancelAllSessionRuns,
} from '../../application/active-session-runs'
import { executeExplicitWaggleCancellation } from '../../application/explicit-waggle-command-cancellation'
import { executeExplicitWaggleCommand } from '../../application/explicit-waggle-command-service'
import { ExplicitWaggleOperationJournal } from '../../ports/explicit-waggle-operation-journal'
import { SessionControlAttachmentService } from '../../ports/session-control-attachment-service'
import { SessionProjectionRepository } from '../../ports/session-projection-repository'
import { registerWaggleHandlers } from '../waggle-handler'
import { inheritedFirstAgentConfig } from './waggle-handler.test-fixtures'

const SESSION_ID = SessionId('session-1')
const SELECTED_MODEL = SupportedModelId('openai/gpt-5.4')
const attachmentService = SessionControlAttachmentService.of({
  assertCapacity: () => Effect.void,
  discardUnbound: () => Effect.void,
  prepare: () => Effect.die('unused'),
  bind: () => Effect.die('unused'),
  cleanupUnreferenced: attachmentCleanupMock,
  resolve: attachmentResolveMock,
  release: () => Effect.die('unused'),
})
const sessionProjection = SessionProjectionRepository.of(
  fromPartial({ getOptional: () => Effect.succeed(null) }),
)
const operationJournal = ExplicitWaggleOperationJournal.of({
  claim: journalClaimMock,
  complete: journalCompleteMock,
})

function provideExplicitWaggleServices<A, E, R>(effect: Effect.Effect<A, E, R>) {
  return effect.pipe(
    Effect.provideService(SessionControlAttachmentService, attachmentService),
    Effect.provideService(ExplicitWaggleOperationJournal, operationJournal),
    Effect.provideService(SessionProjectionRepository, sessionProjection),
  )
}

function getSendHandler() {
  const call = typedHandleMock.mock.calls.find(
    (args: readonly unknown[]) => args[0] === 'agent:send-waggle-message',
  )
  const handler = call?.[1]
  if (typeof handler !== 'function') {
    throw new Error('Expected agent:send-waggle-message handler to be registered')
  }
  return handler
}

function getCancelHandler() {
  const call = typedOnMock.mock.calls.find(
    (args: readonly unknown[]) => args[0] === 'agent:cancel-waggle',
  )
  const handler = call?.[1]
  if (typeof handler !== 'function') {
    throw new Error('Expected agent:cancel-waggle handler to be registered')
  }
  return handler
}

function sendWaggle(text = 'Review this patch') {
  return Effect.runPromise(
    getSendHandler()(
      {},
      SESSION_ID,
      { text, thinkingLevel: 'medium', attachments: [] },
      SELECTED_MODEL,
      inheritedFirstAgentConfig(),
    ),
  )
}

describe('registerWaggleHandlers', () => {
  beforeEach(() => {
    cancelAllSessionRuns()
    executeWaggleRunMock.mockReset()
    acquireSessionHostRunLeaseMock.mockReset().mockReturnValue(Effect.succeed({ release: vi.fn() }))
    isGuiAttachedToRemoteSessionHostMock.mockReset().mockReturnValue(false)
    publishSessionHostEventMock.mockReset()
    settleExternalSessionRunMock
      .mockReset()
      .mockReturnValue(Effect.succeed({ accepted: true, stateRevision: 3 }))
    prepareExternalSessionRunReplacementMock
      .mockReset()
      .mockReturnValue(Effect.succeed({ accepted: true, stateRevision: 2, intent: {} }))
    activatePreparedExternalSessionRunMock
      .mockReset()
      .mockReturnValue(Effect.succeed({ accepted: true, stateRevision: 3, intent: {} }))
    dispatchLocalSessionCommandMock
      .mockReset()
      .mockImplementation((input) =>
        provideExplicitWaggleServices(executeExplicitWaggleCommand(input)),
      )
    attachmentResolveMock.mockReset().mockReturnValue(Effect.succeed([]))
    attachmentCleanupMock.mockReset().mockReturnValue(Effect.void)
    journalClaimMock.mockReset().mockReturnValue(Effect.succeed({ status: 'claimed' }))
    journalCompleteMock.mockReset().mockReturnValue(Effect.void)
    typedHandleMock.mockReset()
    typedOnMock.mockReset()
  })

  it('starts the Waggle stream buffer with the resolved runtime model for inherited first-agent runs', async () => {
    executeWaggleRunMock.mockImplementation((input) =>
      Effect.sync(() => {
        input.onRunPrepared?.(SELECTED_MODEL)
        input.onEvent?.(
          { type: 'agent_end', runId: 'nested-waggle', reason: 'stop', timestamp: 2 },
          { agentIndex: 0, agentLabel: 'Architect', turn: 1 },
        )
        input.onTurnEvent?.({ type: 'collaboration-completed', sessionId: SESSION_ID })
        return { outcome: 'success', newMessages: [] }
      }),
    )

    registerWaggleHandlers()
    await sendWaggle()

    expect(publishSessionHostEventMock).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'session-transport',
        sessionId: SESSION_ID,
        event: expect.objectContaining({ type: 'agent_start', model: SELECTED_MODEL }),
      }),
    )
    expect(publishSessionHostEventMock).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'session-waggle-transport', sessionId: SESSION_ID }),
    )
    expect(publishSessionHostEventMock).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'session-waggle-turn', sessionId: SESSION_ID }),
    )
  })

  it('routes the exact explicit Waggle request through the owning Session Host', async () => {
    isGuiAttachedToRemoteSessionHostMock.mockReturnValue(true)
    dispatchLocalSessionCommandMock.mockImplementationOnce((input) =>
      Effect.succeed({
        contract: 'session-waggle-v1',
        response: {
          contractVersion: 1,
          requestId: input.payload.request.requestId,
          idempotencyKey: input.payload.request.idempotencyKey,
          replayed: false,
          report: { outcome: 'delivered' },
        },
      }),
    )
    registerWaggleHandlers()
    await expect(sendWaggle()).resolves.toEqual({ outcome: 'delivered' })
    expect(executeWaggleRunMock).not.toHaveBeenCalled()
    const command = dispatchLocalSessionCommandMock.mock.calls[0]?.[0]
    expect(command).toMatchObject({
      caller: { callerId: 'gui:local-user' },
      payload: { contract: 'session-waggle-v1' },
    })
    expect(command.payload.request).toMatchObject({
      sessionId: SESSION_ID,
      model: SELECTED_MODEL,
      config: inheritedFirstAgentConfig(),
      payload: { text: 'Review this patch' },
    })
  })

  it('refuses explicit Waggle starts while the Host holds session removal admission', async () => {
    const release = acquireSessionRemovalFence(SESSION_ID)
    try {
      registerWaggleHandlers()
      await expect(sendWaggle()).rejects.toThrow('being archived or deleted')
      expect(executeWaggleRunMock).not.toHaveBeenCalled()
      expect(prepareExternalSessionRunReplacementMock).not.toHaveBeenCalled()
    } finally {
      release()
    }
  })

  it('cancels an owner-side Waggle while durable replacement preparation is pending', async () => {
    isGuiAttachedToRemoteSessionHostMock.mockReturnValue(true)
    const preparation = Promise.withResolvers<{
      accepted: true
      stateRevision: number
      intent: Record<string, never>
    }>()
    prepareExternalSessionRunReplacementMock.mockReturnValue(
      Effect.promise(() => preparation.promise),
    )
    dispatchLocalSessionCommandMock.mockImplementation((input) => {
      const command = input.payload
      if (command.contract === 'session-waggle-v1') {
        return provideExplicitWaggleServices(
          executeExplicitWaggleCommand({ caller: input.caller, payload: command }),
        )
      }
      if (command.contract === 'session-waggle-cancel-v1') {
        return executeExplicitWaggleCancellation({ caller: input.caller, payload: command })
      }
      return Effect.die('unexpected command')
    })
    registerWaggleHandlers()

    const running = sendWaggle()
    await vi.waitFor(() => expect(prepareExternalSessionRunReplacementMock).toHaveBeenCalledOnce())
    await Effect.runPromise(getCancelHandler()({}, SESSION_ID))
    preparation.resolve({ accepted: true, stateRevision: 2, intent: {} })

    await expect(running).rejects.toThrow()
    expect(executeWaggleRunMock).not.toHaveBeenCalled()
    expect(dispatchLocalSessionCommandMock).toHaveBeenCalledTimes(2)
    expect(dispatchLocalSessionCommandMock.mock.calls[1]?.[0]).toMatchObject({
      payload: { contract: 'session-waggle-cancel-v1', request: { sessionId: SESSION_ID } },
    })
  })

  it('marks an in-progress Waggle worktree launch as failed when setup is refused', async () => {
    executeWaggleRunMock.mockImplementation((input) =>
      Effect.sync(() => {
        input.onWorktreeLaunch?.({
          stage: 'preparing-workspace',
          details: ['Preparing the session worktree'],
        })
        return {
          outcome: 'error',
          message: 'Could not create worktree',
          code: 'worktree-creation-failed',
        }
      }),
    )

    registerWaggleHandlers()
    await sendWaggle()

    expect(publishSessionHostEventMock).toHaveBeenCalledWith({
      kind: 'session-worktree-launch',
      sessionId: SESSION_ID,
      model: SELECTED_MODEL,
      mode: 'waggle',
      event: { type: 'failure', errorMessage: 'Could not create worktree' },
    })
  })
})
