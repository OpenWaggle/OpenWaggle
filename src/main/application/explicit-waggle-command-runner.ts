import type { toAgentSendPayload } from '@shared/schemas/validation'
import type { toWaggleConfig } from '@shared/schemas/waggle'
import type { HydratedAgentSendPayload } from '@shared/types/agent'
import type { SessionId, SupportedModelId } from '@shared/types/brand'
import * as Effect from 'effect/Effect'
import { publishSessionHostEvent } from '../session-host/session-host-events'
import { publishExplicitWaggleResult } from './explicit-waggle-command-result'
import { withRetainedScratchDirectory } from './session-scratch-retention'
import {
  toWaggleKernelExecutionContext,
  type WaggleExecutionContext,
} from './waggle-run-execution-context'
import { executeWaggleRun } from './waggle-run-service'

export function runRegisteredExplicitWaggle(
  input: {
    readonly sessionId: SessionId
    readonly runId: string
    readonly payload: ReturnType<typeof toAgentSendPayload>
    readonly hydratedAttachments: HydratedAgentSendPayload['attachments']
    readonly model: SupportedModelId
    readonly config: ReturnType<typeof toWaggleConfig>
    readonly abortController: AbortController
  } & Partial<WaggleExecutionContext>,
) {
  return Effect.gen(function* () {
    let didReportWorktreeLaunch = false
    // Held for the whole Waggle, not only each turn, so archiving the Session between two agents'
    // turns does not delete temp files the next turn still uses.
    const result = yield* withRetainedScratchDirectory(
      input.sessionId,
      executeWaggleRun({
        sessionId: input.sessionId,
        runId: input.runId,
        payload: input.payload,
        hydratedAttachments: input.hydratedAttachments,
        model: input.model,
        config: input.config,
        ...toWaggleKernelExecutionContext(input),
        ...(input.agentMemoryOff ? { agentMemoryOff: true } : {}),
        signal: input.abortController.signal,
        onRunPrepared: (runtimeModel) => startWaggleStream(input, runtimeModel),
        onEvent: (event, meta) => {
          publishSessionHostEvent({
            kind: 'session-waggle-transport',
            sessionId: input.sessionId,
            event,
            meta,
          })
          if (event.type !== 'agent_end') {
            publishSessionHostEvent({
              kind: 'session-transport',
              sessionId: input.sessionId,
              event,
            })
          }
        },
        onTurnEvent: (event) =>
          publishSessionHostEvent({
            kind: 'session-waggle-turn',
            sessionId: input.sessionId,
            event,
          }),
        onWorktreeLaunch: (progress) => {
          didReportWorktreeLaunch = true
          publishSessionHostEvent({
            kind: 'session-worktree-launch',
            sessionId: input.sessionId,
            model: input.model,
            mode: 'waggle',
            event: { type: 'progress', progress },
          })
        },
        onTitleAssigned: () =>
          publishSessionHostEvent({
            kind: 'session-list-changed',
            sessionId: input.sessionId,
            change: 'updated',
          }),
      }),
    )

    if (result.outcome === 'error' && didReportWorktreeLaunch) {
      publishSessionHostEvent({
        kind: 'session-worktree-launch',
        sessionId: input.sessionId,
        model: input.model,
        mode: 'waggle',
        event: { type: 'failure', errorMessage: result.message },
      })
    }
    publishExplicitWaggleResult(input.sessionId, input.runId, result)
    return result
  })
}

function startWaggleStream(
  input: { readonly sessionId: SessionId; readonly runId: string },
  runtimeModel: SupportedModelId,
) {
  publishSessionHostEvent({
    kind: 'session-transport',
    sessionId: input.sessionId,
    event: {
      type: 'agent_start',
      timestamp: Date.now(),
      runId: input.runId,
      model: runtimeModel,
    },
  })
}
