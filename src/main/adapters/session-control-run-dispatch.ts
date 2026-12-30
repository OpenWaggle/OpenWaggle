import type { AgentTransportEvent } from '@shared/types/stream'
import type { WaggleInvocation } from '@shared/types/waggle'
import * as Effect from 'effect/Effect'
import type { AgentRunResult } from '../application/agent-run/types'
import { executeAgentRun } from '../application/agent-run-service'
import { explicitWaggleTerminalResult } from '../application/explicit-waggle-command-result'
import { runRegisteredExplicitWaggle } from '../application/explicit-waggle-command-runner'
import { scheduledTaskHooks } from '../application/scheduled-task-hooks'
import { requestSessionTitleRefinement } from '../application/session-title-scheduler'
import type { WaggleExecutionContext } from '../application/waggle-run-execution-context'
import { followUpAttachmentOwner } from '../domain/session-control/message-aggregate'
import { AgentRequestedWaggleService } from '../ports/agent-requested-waggle-service'
import { SessionControlAttachmentService } from '../ports/session-control-attachment-service'
import type { SessionControlRunExecutionInput } from '../ports/session-control-run-executor'
import { SessionOrchestrationUpdateRepository } from '../ports/session-orchestration-update-repository'
import { SessionReportRepository } from '../ports/session-report-repository'
import { publishSessionHostEvent } from '../session-host/session-host-events'
import {
  markOrchestrationUpdatesDelivered,
  markReportsDelivered,
  markSpecificationUpdatesDelivered,
  pendingUpdatesForRequestedWaggle,
} from './session-control-run-context-delivery'
import { publishRunFailure, publishRunStartFailure } from './session-control-run-result'
import {
  narrowRunAuthorization,
  type ResolvedSessionRunExecution,
  resolvedRunSpecialization,
} from './session-run-execution-profile'

interface RegisteredRunInput {
  readonly request: SessionControlRunExecutionInput
  readonly execution: ResolvedSessionRunExecution
  readonly controller: AbortController
  readonly allowModelMultiAgent: boolean
}

type RegisteredRunContext = Effect.Success<ReturnType<typeof loadRegisteredRunContext>>

function loadRegisteredRunContext(input: RegisteredRunInput) {
  return Effect.gen(function* () {
    const attachments = yield* SessionControlAttachmentService
    const requestedWaggle = yield* AgentRequestedWaggleService
    const orchestration = yield* SessionOrchestrationUpdateRepository
    const reports = yield* SessionReportRepository
    const resolvedAttachments = yield* attachments.resolve({
      attachmentIds: input.request.intent.attachmentIds,
      sessionId: input.request.sessionId,
      ownerCallerId: followUpAttachmentOwner(input.request.intent),
    })
    return {
      requestedWaggle,
      orchestration,
      reports,
      resolvedAttachments,
      preparedAttachments: resolvedAttachments.map(
        ({ source: _source, ...attachment }) => attachment,
      ),
      pendingReports: yield* reports.listPending({ targetSessionId: input.request.sessionId }),
      pendingOrchestration: yield* orchestration.listPending({
        parentSessionId: input.request.sessionId,
      }),
      pendingSpecifications: yield* orchestration.listPendingSpecifications({
        workerSessionId: input.request.sessionId,
      }),
    }
  })
}

function executionContext(input: RegisteredRunInput, context: RegisteredRunContext) {
  const runAuthorizationOverride = narrowRunAuthorization(
    input.request.intent.runAuthorizationOverride,
    input.execution.authorizationCeiling,
  )
  const result: WaggleExecutionContext = {
    ...(runAuthorizationOverride === undefined ? {} : { runAuthorizationOverride }),
    authorityCallerId: input.request.intent.callerId,
    ...resolvedRunSpecialization(input.execution),
    sessionIdentityContext: input.execution.identityContext,
    runIdentityContext: input.execution.runIdentityContext,
    peerAgentReports: context.pendingReports,
    onPeerAgentReportsDelivered: (reportIds) => {
      markReportsDelivered(context.reports, input.request, reportIds)
    },
    orchestrationUpdates: context.pendingOrchestration,
    onOrchestrationUpdatesDelivered: (updateIds) => {
      markOrchestrationUpdatesDelivered(context.orchestration, input.request, updateIds)
    },
    delegationSpecificationUpdates: context.pendingSpecifications,
    onDelegationSpecificationUpdatesDelivered: (updateIds) => {
      markSpecificationUpdatesDelivered(context.orchestration, input.request, updateIds)
    },
    sessionCapabilities: input.execution.sessionCapabilities,
    modelMultiAgentEnabled: input.allowModelMultiAgent,
  }
  return result
}

/**
 * Tracks the event that tells clients a Run has ended: Pi's last `agent_end` that is not followed
 * by an automatic retry. Its time is when the Run was seen to end, which decides whether a
 * Follow-up accepted meanwhile is an explicit retry (see `planRunSettlement`).
 */
function trackTerminalEvent() {
  let terminal: { readonly at: number; readonly failed: boolean } | undefined
  return {
    observe(event: AgentTransportEvent) {
      if (event.type !== 'agent_end' || event.willRetry) return
      terminal = { at: Date.now(), failed: event.reason === 'error' }
    },
    get current() {
      return terminal
    },
  }
}

/** Ends a failed Run, publishing its terminal event once if Pi or the kernel did not. */
function endFailedRun(
  request: SessionControlRunExecutionInput,
  result: Extract<AgentRunResult, { outcome: 'error' | 'invalid-model' | 'not-found' }>,
  terminal: ReturnType<typeof trackTerminalEvent>,
) {
  const ended = terminal.current
  if (!ended) {
    publishRunFailure(request, result)
    return { terminalEventAt: Date.now() }
  }
  return ended.failed
    ? { terminalEventAt: ended.at }
    : { terminalEventAt: ended.at, failure: { code: result.code } }
}

/** What the Run sends the model: the request's text, its attachments and visualization. */
function runPayload(input: RegisteredRunInput, context: RegisteredRunContext) {
  const { text, visualizationContext } = input.request.intent
  return {
    text,
    attachments: context.preparedAttachments,
    ...(visualizationContext ? { visualizationContext } : {}),
  }
}

function runQueuedWaggle(
  input: RegisteredRunInput,
  context: RegisteredRunContext,
  waggle: WaggleInvocation,
) {
  const payload = { ...runPayload(input, context), waggle }
  return Effect.map(
    runRegisteredExplicitWaggle({
      sessionId: input.request.sessionId,
      runId: input.request.runId,
      payload,
      model: input.execution.model,
      config: waggle.config,
      abortController: input.controller,
      hydratedAttachments: context.resolvedAttachments,
      ...executionContext(input, context),
    }),
    (result) => ({
      mode: 'waggle' as const,
      result: explicitWaggleTerminalResult(result),
      resourceResult: result,
      payload,
      // The Waggle runner publishes the Run's single agent_end just before it returns.
      terminalEventAt: Date.now(),
    }),
  )
}

/** A Heartbeat Run's tools decide its Run outcome when it reported none (#388). */
function noteHeartbeatRunEnd(input: RegisteredRunInput, result: AgentRunResult) {
  if (input.execution.scheduledTask?.kind !== 'heartbeat') return
  scheduledTaskHooks().heartbeatRunEnded({
    sessionId: input.request.sessionId,
    runId: String(input.request.runId),
    completed: result.outcome === 'success',
    toolUses:
      result.outcome === 'success'
        ? result.newMessages.flatMap((message) =>
            message.parts.flatMap((part) =>
              part.type === 'tool-call'
                ? [{ name: part.toolCall.name, args: part.toolCall.args }]
                : [],
            ),
          )
        : [],
  })
}

function runOriginFields(input: RegisteredRunInput) {
  const { execution, request } = input
  const includeSender =
    execution.sender && !request.intent.hiveWake && !request.intent.visualizationCheck
  return {
    ...(execution.scheduledTask ? { scheduledTask: execution.scheduledTask } : {}),
    ...(execution.changeRequestWatch ? { changeRequestWatch: execution.changeRequestWatch } : {}),
    ...(includeSender ? { sender: execution.sender } : {}),
    ...(execution.worker ? { worker: true as const } : {}),
    ...(request.intent.hiveWake ? { hiveWake: true as const } : {}),
    ...(request.intent.visualizationCheck
      ? { visualizationCheck: { sources: request.intent.visualizationCheck.sources } }
      : {}),
  }
}

function runClassic(input: RegisteredRunInput, context: RegisteredRunContext) {
  return Effect.gen(function* () {
    const payload = runPayload(input, context)
    let didReportWorktreeLaunch = false
    const terminal = trackTerminalEvent()
    const result = yield* executeAgentRun({
      sessionId: input.request.sessionId,
      runId: input.request.runId,
      model: input.execution.model,
      ...(input.execution.thinkingLevel ? { thinkingLevel: input.execution.thinkingLevel } : {}),
      payload,
      hydratedAttachments: context.resolvedAttachments,
      ...executionContext(input, context),
      ...runOriginFields(input),
      signal: input.controller.signal,
      onEvent: (event) => {
        terminal.observe(event)
        publishSessionHostEvent({
          kind: 'session-transport',
          sessionId: input.request.sessionId,
          event,
        })
      },
      onWorktreeLaunch: (progress) => {
        didReportWorktreeLaunch = true
        publishSessionHostEvent({
          kind: 'session-worktree-launch',
          sessionId: input.request.sessionId,
          model: input.execution.model,
          mode: 'classic',
          event: { type: 'progress', progress },
        })
      },
      onTitleAssigned: () => {
        publishSessionHostEvent({
          kind: 'session-list-changed',
          sessionId: input.request.sessionId,
          change: 'updated',
        })
      },
    })
    noteHeartbeatRunEnd(input, result)
    let ending: {
      readonly terminalEventAt?: number
      readonly failure?: { readonly code: string }
    } = terminal.current ? { terminalEventAt: terminal.current.at } : {}
    if (
      result.outcome === 'invalid-model' ||
      result.outcome === 'not-found' ||
      result.outcome === 'error'
    ) {
      if (didReportWorktreeLaunch) {
        publishSessionHostEvent({
          kind: 'session-worktree-launch',
          sessionId: input.request.sessionId,
          model: input.execution.model,
          mode: 'classic',
          event: { type: 'failure', errorMessage: result.message },
        })
      }
      ending = endFailedRun(input.request, result, terminal)
    }
    if (result.outcome === 'success') {
      const {
        peerAgentReports: _reports,
        onPeerAgentReportsDelivered: _reportsDelivered,
        orchestrationUpdates: _updates,
        onOrchestrationUpdatesDelivered,
        delegationSpecificationUpdates: _specifications,
        onDelegationSpecificationUpdatesDelivered: _specificationsDelivered,
        ...authority
      } = executionContext(input, context)
      yield* context.requestedWaggle.runIfRequested({
        sessionId: input.request.sessionId,
        runId: input.request.runId,
        messages: result.newMessages,
        model: input.execution.model,
        controller: input.controller,
        // The classic Run already delivered its reports; Waggle inherits authority and pending updates.
        authority: {
          ...authority,
          orchestrationUpdates: yield* pendingUpdatesForRequestedWaggle(
            context.orchestration,
            input.request,
          ),
          ...(onOrchestrationUpdatesDelivered ? { onOrchestrationUpdatesDelivered } : {}),
        },
      })
    }
    return { mode: 'classic' as const, result, resourceResult: result, payload, ...ending }
  })
}

export function executeRegisteredRun(input: RegisteredRunInput) {
  return Effect.gen(function* () {
    const context = yield* loadRegisteredRunContext(input).pipe(
      Effect.tapError((error) => Effect.sync(() => publishRunStartFailure(input.request, error))),
    )
    const waggle = input.request.intent.waggle
    const ran = yield* waggle ? runQueuedWaggle(input, context, waggle) : runClassic(input, context)
    // A first turn that answered settles any Title refinement its vague request was owed.
    requestSessionTitleRefinement(input.request.sessionId)
    return ran
  })
}
