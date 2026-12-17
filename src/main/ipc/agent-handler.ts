import { decodeUnknownOrThrow, Schema, SchemaCheck } from '@shared/schema'
import {
  agentLoopResponseInputSchema,
  toAgentLoopResponseInput,
} from '@shared/schemas/agent-loop-interaction'
import { compactionRefusalOutcome } from '@shared/domain/compaction-refusals'
import { agentSendPayloadSchema, toAgentSendPayload } from '@shared/schemas/validation'
import type { AgentSendPayload } from '@shared/types/agent'
import type { AgentLoopInteractionErrorCode } from '@shared/types/agent-loop-interaction'
import { SessionId } from '@shared/types/brand'
import type { ManualCompactionOutcome } from '@shared/types/context-usage'
import type { SupportedModelId } from '@shared/types/llm'
import { SESSION_CONTROL_CONTRACT_VERSION } from '@shared/types/session-control'
import { SESSION_QUERY_CONTRACT_VERSION } from '@shared/types/session-query'
import * as Effect from 'effect/Effect'
import { getPhaseForSession } from '../agent/phase-tracker'
import { cleanupSessionRun } from '../agent/session-cleanup'
import { dispatchGuiSessionCommand } from '../application/gui-session-command'
import { interruptSessionRunThrough } from '../application/session-run-interruption-command'
import { durableSessionRunId } from '../domain/session-control/root-session-project-reach'
import { readAfterFlushingSession, setWindowShownSessions } from '../utils/broadcast'
import {
  clearAgentPhase,
  clearStreamBuffer,
  emitRunCompleted,
  getStreamBuffer,
} from '../utils/stream-bridge'
import { cancelAllSessionRuns } from './active-agent-runs'
import { hostHandle, typedHandle } from './typed-ipc'

/** At most this many: a window shows a handful of Sessions at once. */
const MAX_SHOWN_SESSIONS = 64
const shownSessionIdsSchema = Schema.Array(
  Schema.String.pipe(Schema.fromBrand('SessionId', SessionId)),
).pipe(Schema.check(SchemaCheck.maxItems(MAX_SHOWN_SESSIONS)))

function clearSessionTransportState(sessionId: SessionId) {
  clearAgentPhase(sessionId)
  clearStreamBuffer(sessionId)
  cleanupSessionRun(sessionId)
}

function emitCancelledCompletion(sessionId: SessionId) {
  // Named by the Run the stream buffer held (the classic Run behind a requested Waggle), so the
  // renderer credits it to that Run.
  const buffered = getStreamBuffer(sessionId)?.runId
  const runId = buffered === undefined ? undefined : durableSessionRunId(buffered)
  clearSessionTransportState(sessionId)
  emitRunCompleted(sessionId, runId ? { runId } : {})
}

/**
 * Pi persists runtime progress into its session file as the run proceeds, so
 * graceful shutdown no longer reconstructs partial assistant messages from
 * stream chunks.
 */
export function persistAllActiveRuns() {
  return Effect.void
}

function registerAgentRunHandlers() {
  typedHandle(
    'agent:send-message',
    (_event, sessionId: SessionId, payload: AgentSendPayload, _model: SupportedModelId) =>
      Effect.gen(function* () {
        const validatedPayload = toAgentSendPayload(
          decodeUnknownOrThrow(agentSendPayloadSchema, payload),
        )
        const result = yield* dispatchGuiSessionCommand({
          caller: { callerId: 'gui:local-user', workingDirectory: process.cwd() },
          payload: {
            contract: 'session-control-v2',
            request: {
              contractVersion: SESSION_CONTROL_CONTRACT_VERSION,
              requestId: globalThis.crypto.randomUUID(),
              idempotencyKey: globalThis.crypto.randomUUID(),
              command: {
                operation: 'message',
                sessionId,
                input: {
                  text: validatedPayload.text,
                  attachmentIds: validatedPayload.attachments.map((attachment) => attachment.id),
                  ...(validatedPayload.visualizationContext
                    ? { visualizationContext: validatedPayload.visualizationContext }
                    : {}),
                },
              },
            },
          },
        })
        if (result.contract !== 'session-control-v2') {
          return yield* Effect.die(new Error('Session Control returned the wrong contract.'))
        }
        const outcome = result.response.outcome
        if (outcome.effect === 'rejected') {
          return { outcome: 'refused', message: outcome.code, code: outcome.code } as const
        }
        // The Host keeps a message as a Follow-up, not a Run, while the Session has a Run or waiting
        // Follow-ups (a failed Run pauses them). No completion will follow for this send.
        if (outcome.effect === 'queued-follow-up') return { outcome: 'queued' } as const
        // Naming the Run lets the renderer credit only that Run's completion to this send.
        return outcome.effect === 'started-run'
          ? ({ outcome: 'delivered', runId: outcome.runId } as const)
          : ({ outcome: 'delivered' } as const)
      }),
  )

  typedHandle('agent:cancel', (_event, sessionId?: SessionId) =>
    Effect.gen(function* () {
      if (!sessionId) {
        const cancelledSessionIds = cancelAllSessionRuns()
        for (const id of cancelledSessionIds) {
          emitCancelledCompletion(id)
        }
        return
      }
      yield* interruptSessionRunThrough(dispatchGuiSessionCommand, sessionId)
    }),
  )
}

function registerAgentInteractionHandlers() {
  typedHandle('agent:respond-interaction', (_event, input) =>
    Effect.gen(function* () {
      const decoded = decodeUnknownOrThrow(agentLoopResponseInputSchema, input)
      const normalized = toAgentLoopResponseInput(decoded)
      const pending = yield* dispatchGuiSessionCommand({
        caller: { callerId: 'gui:local-user', workingDirectory: process.cwd() },
        payload: {
          contract: 'session-query-v2',
          request: {
            contractVersion: SESSION_QUERY_CONTRACT_VERSION,
            requestId: globalThis.crypto.randomUUID(),
            query: { operation: 'requests-list', sessionId: normalized.sessionId },
          },
        },
      })
      const interaction =
        pending.contract === 'session-query-v2' &&
        pending.response.outcome.operation === 'requests-list' &&
        !('error' in pending.response.outcome)
          ? pending.response.outcome.requests.find(
              (candidate) =>
                candidate.runId === normalized.runId &&
                candidate.interactionId === normalized.interactionId &&
                candidate.kind === normalized.kind,
            )
          : undefined
      if (!interaction) {
        return {
          ok: false,
          error: {
            code: 'interaction-not-found' as const,
            message: 'No pending agent-loop interaction matches this response.',
          },
        }
      }
      const authorization =
        interaction.kind === 'confirm' && interaction.purpose === 'authorization'
      const result = yield* dispatchGuiSessionCommand({
        caller: { callerId: 'gui:local-user', workingDirectory: process.cwd() },
        payload: {
          contract: 'session-control-v2',
          request: {
            contractVersion: SESSION_CONTROL_CONTRACT_VERSION,
            requestId: globalThis.crypto.randomUUID(),
            idempotencyKey: globalThis.crypto.randomUUID(),
            command: {
              operation: authorization ? 'approval-respond' : 'request-respond',
              sessionId: normalized.sessionId,
              runId: normalized.runId,
              interactionId: normalized.interactionId,
              kind: normalized.kind,
              response: normalized.response,
            },
          },
        },
      })
      const outcome = result.contract === 'session-control-v2' ? result.response.outcome : undefined
      if (outcome?.effect === 'interaction-resolved') {
        return {
          ok: true,
          interactionId: outcome.interactionId,
          status: outcome.status,
        } as const
      }
      const supportedCodes: readonly AgentLoopInteractionErrorCode[] = [
        'interaction-not-found',
        'interaction-mismatch',
        'invalid-response-payload',
        'custom-renderer-unavailable',
        'interaction-requires-person',
      ]
      const rejectedCode = outcome?.effect === 'rejected' ? outcome.code : 'interaction-mismatch'
      const code =
        supportedCodes.find((candidate) => candidate === rejectedCode) ?? 'interaction-mismatch'
      return { ok: false, error: { code, message: rejectedCode } } as const
    }),
  )
}

function registerAgentStateHandlers() {
  typedHandle('agent:get-phase', (_event, sessionId: SessionId) =>
    Effect.sync(() => getPhaseForSession(sessionId)),
  )

  typedHandle('agent:set-shown-sessions', (event, sessionIds: unknown) =>
    Effect.sync(() =>
      setWindowShownSessions(event.sender, decodeUnknownOrThrow(shownSessionIdsSchema, sessionIds)),
    ),
  )

  typedHandle('agent:get-background-run', (_event, sessionId: SessionId) =>
    // The snapshot holds every delta the buffer has seen; the ones still coalescing go out first,
    // so none reaches the window after a snapshot that already contains its text.
    Effect.sync(() => readAfterFlushingSession(sessionId, () => getStreamBuffer(sessionId))),
  )

  hostHandle('agent:list-active-runs')

  hostHandle('agent:get-context-usage')

  hostHandle('agent:list-extension-commands')
}

function registerAgentCompactionHandlers() {
  typedHandle(
    'agent:compact-session',
    (_event, sessionId: SessionId, model: SupportedModelId, customInstructions?: string) =>
      Effect.gen(function* () {
        const requestId = globalThis.crypto.randomUUID()
        const dispatch = Effect.map(
          dispatchGuiSessionCommand({
            caller: { callerId: 'gui:local-user' },
            payload: {
              contract: 'local-compaction-v1',
              request: {
                requestId,
                sessionId,
                model,
                ...(customInstructions !== undefined ? { customInstructions } : {}),
              },
            },
          }),
          (result) => ({ status: 'dispatched' as const, result }),
        )
        // Expected outcomes, answered as such: a failed IPC call is logged as an error.
        const dispatched = yield* Effect.catch(dispatch, (failure) => {
          const refusal = compactionRefusalOutcome(failure)
          return refusal ? Effect.succeed(refusal) : Effect.fail(failure)
        })
        if (dispatched.status !== 'dispatched') return dispatched
        const { result } = dispatched
        if (
          result.contract !== 'local-compaction-v1' ||
          result.response.requestId !== requestId ||
          result.response.sessionId !== sessionId
        ) {
          return yield* Effect.fail(
            new Error('Session Host returned an invalid compaction response.'),
          )
        }
        const outcome: ManualCompactionOutcome = {
          status: 'compacted',
          result: result.response.result,
        }
        return outcome
      }),
  )
}

export function registerAgentHandlers() {
  registerAgentRunHandlers()
  registerAgentInteractionHandlers()
  registerAgentStateHandlers()
  registerAgentCompactionHandlers()
}
