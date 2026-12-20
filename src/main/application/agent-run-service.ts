/**
 * AgentRunService — application-layer coordination for agent message execution.
 *
 * Extracts business logic from agent-handler.ts into Effect programs
 * that depend on hexagonal ports. The handler retains transport concerns
 * (abort controllers, active run tracking, stream buffers, IPC emission).
 */

import type { SessionNode } from '@shared/types/session-node'
import { formatErrorMessage } from '@shared/utils/node-error'
import * as Effect from 'effect/Effect'
import { createLogger } from '../logger'
import { AgentKernelService } from '../ports/agent-kernel-service'
import { SessionProjectionRepository } from '../ports/session-projection-repository'
import {
  BOUNDED_TOOL_OUTPUT,
  type ProjectedSessionNodeInput,
  SessionRepository,
} from '../ports/session-repository'
import { clearDurableActiveRun, recordDurableActiveRun } from './agent-run/active-run'
import {
  appendDurableAgentLoopEvents,
  type DurableAgentLoopEvent,
} from './agent-run/agent-loop-events'
import { hydrateAgentRunPayload, runAgentKernel } from './agent-run/kernel'
import { buildAgentRunOutcome, recoverAgentRunFailure } from './agent-run/outcome'
import { loadAgentRunPreflight } from './agent-run/preflight'
import { createAgentRunObservers } from './agent-run/run-observers'
import type { ActiveRunIdentity, AgentRunInput } from './agent-run/types'
import { createWorktreeLaunchEventCollector } from './agent-run/worktree-launch-event'
import { listRuntimeEnabledOpenWaggleExtensionPackagePaths } from './extension-runtime-service'
import { announceReplacedPiTranscript } from './pi-session-deleted-files'
import {
  loadPersistedRunNodes,
  mapPersistedRunResourceNodes,
  type PersistedRunResourceNodes,
} from './session-resource-node-mapping'

export type { AgentRunInput } from './agent-run/types'

const logger = createLogger('agent-run-service')

/** The persisted assistant node with the greatest created order (the run's final assistant turn). */
export function resolveLatestAssistantNodeId(
  nodes: readonly ProjectedSessionNodeInput[],
  persistedNodes?:
    | readonly (Pick<SessionNode, 'createdOrder' | 'role'> & { readonly id: string })[]
    | null,
) {
  let latest: ProjectedSessionNodeInput | null = null
  for (const node of nodes) {
    if (node.role === 'assistant' && (latest === null || node.createdOrder > latest.createdOrder)) {
      latest = node
    }
  }
  if (!latest || !persistedNodes) {
    const result: string | null = latest?.id ?? null
    return result
  }
  /*
   * Saving can rename an entry whose id another Session already held (ADR 0049); the saved node
   * keeps the snapshot's created order. Anchoring to the snapshot's id would name the other
   * Session's node.
   */
  const anchor = latest
  if (persistedNodes.some((node) => node.id === anchor.id)) {
    const result: string | null = anchor.id
    return result
  }
  const renamed = persistedNodes.find(
    (node) => node.createdOrder === anchor.createdOrder && node.role === 'assistant',
  )
  const result: string | null = renamed?.id ?? anchor.id
  return result
}

/**
 * Validate preconditions, execute the agent run, and persist results.
 * Returns a discriminated union describing the outcome.
 *
 * The handler reads the outcome and performs transport actions
 * (IPC emission, stream buffer, active run cleanup).
 */
function executeAgentRunNow(input: AgentRunInput) {
  let assignedTitle: string | undefined
  let activeRunIdentity: ActiveRunIdentity | null = null
  // Whether the agent got the message: a failure after that point is not a refused send.
  let reachedAgent = false
  let persistedResources: PersistedRunResourceNodes | null = null
  const durableAgentLoopEvents: DurableAgentLoopEvent[] = []
  const worktreeLaunchEvents = createWorktreeLaunchEventCollector()
  const observers = createAgentRunObservers(input, durableAgentLoopEvents)

  return Effect.gen(function* () {
    const preflight = yield* loadAgentRunPreflight(input, observers)
    if (!preflight.ok) return preflight.result
    assignedTitle = preflight.assignedTitle

    const { sessionRepo, identity } = yield* recordDurableActiveRun(input)
    const sessionProjectionRepo = yield* SessionProjectionRepository
    activeRunIdentity = identity

    const hydratedPayload = yield* hydrateAgentRunPayload(input.payload, input.hydratedAttachments)
    const agentResult = yield* runAgentKernel(
      {
        ...input,
        onWorktreeLaunch: (progress) => {
          input.onWorktreeLaunch?.(progress)
          worktreeLaunchEvents.record(progress)
        },
        onEvent: observers.onEvent,
        onOrchestrationUpdatesDelivered: observers.onOrchestrationUpdatesDelivered,
        onPeerAgentReportsDelivered: observers.onPeerAgentReportsDelivered,
      },
      hydratedPayload,
      preflight,
    )
    /*
     * Whether the agent actually took a turn, which is not the same as the kernel returning: a run whose signal
     * was already aborted returns without prompting at all. Everything below this point is persistence, and a
     * database write failure there is a typed failure that the recovery turns into an ordinary error outcome -
     * reported to the caller as "the agent never received this", which made it restore a review the agent
     * already held. Marking it on the kernel merely returning had the opposite fault: a cancelled-before-prompt
     * run whose persistence then failed was reported as delivered, and the submitted review was discarded.
     */
    reachedAgent = agentResult.aborted !== true && agentResult.newMessages.length > 0
    const worktreeCreatedEvent = worktreeLaunchEvents.createdEvent()
    if (reachedAgent && worktreeCreatedEvent) {
      durableAgentLoopEvents.unshift(worktreeCreatedEvent)
    }
    const existingTree = yield* sessionRepo.getTree(input.sessionId, BOUNDED_TOOL_OUTPUT)
    const sessionSnapshot = appendDurableAgentLoopEvents({
      snapshot: agentResult.sessionSnapshot,
      events: durableAgentLoopEvents,
      runId: input.runId,
      existingNodes: existingTree?.nodes ?? [],
    })
    yield* sessionRepo.persistSnapshot({
      sessionId: input.sessionId,
      nodes: sessionSnapshot.nodes,
      activeNodeId: sessionSnapshot.activeNodeId,
      ...(sessionSnapshot.piProjection === undefined
        ? {}
        : { piProjection: sessionSnapshot.piProjection }),
      piSessionId: agentResult.piSessionId,
      ...(agentResult.piSessionFile === undefined
        ? {}
        : { piSessionFile: agentResult.piSessionFile }),
    })
    announceReplacedPiTranscript(preflight.session, agentResult.piSessionFile)

    const saved = yield* loadPersistedRunNodes({
      sessions: sessionRepo,
      sessionId: input.sessionId,
      existingTree,
      onReadFailure: (error) =>
        logger.warn('Failed to reload persisted run tree for resource provenance', {
          sessionId: input.sessionId,
          runId: input.runId,
          error: formatErrorMessage(error),
        }),
    })
    persistedResources = mapPersistedRunResourceNodes(saved.addedNodes)

    // WS6b: anchor this turn's checkpoint to the run's final assistant node so
    // the transcript can reveal its Turn diff (no-op when no checkpoint/anchor).
    const anchorNodeId = resolveLatestAssistantNodeId(sessionSnapshot.nodes, saved.tree?.nodes)
    if (anchorNodeId) {
      yield* sessionProjectionRepo.setTurnCheckpointAnchor(
        input.sessionId,
        input.runId,
        anchorNodeId,
      )
    }

    return buildAgentRunOutcome({
      agentResult,
      signal: input.signal,
      ...(assignedTitle === undefined ? {} : { assignedTitle }),
      sessionId: input.sessionId,
      runId: input.runId,
      model: input.model,
      ...persistedResources,
    })
  }).pipe(
    Effect.catch((error) =>
      recoverAgentRunFailure({
        reachedAgent,
        error,
        signal: input.signal,
        ...(assignedTitle === undefined ? {} : { assignedTitle }),
        sessionId: input.sessionId,
        runId: input.runId,
        model: input.model,
        ...(persistedResources ? { resources: persistedResources } : {}),
      }),
    ),
    Effect.ensuring(clearDurableActiveRun(() => activeRunIdentity)),
    Effect.ensuring(Effect.sync(observers.dispose)),
  )
}

export function reconcileInterruptedAgentRuns() {
  return Effect.gen(function* () {
    const sessionRepo = yield* SessionRepository
    const sessionProjectionRepo = yield* SessionProjectionRepository
    const agentKernel = yield* AgentKernelService
    const activeRuns = yield* sessionRepo.listActiveRunsForRecovery()

    for (const activeRun of activeRuns) {
      const identity: ActiveRunIdentity = {
        sessionId: activeRun.sessionId,
        runId: activeRun.runId,
      }
      const session = yield* sessionProjectionRepo.getOptional(
        activeRun.sessionId,
        BOUNDED_TOOL_OUTPUT,
      )
      if (!session) {
        yield* sessionRepo.clearActiveRun(identity)
        continue
      }
      const enabledOpenWaggleExtensionPackagePaths = session.projectPath
        ? yield* listRuntimeEnabledOpenWaggleExtensionPackagePaths(session.projectPath)
        : undefined

      yield* agentKernel
        .getSessionSnapshot({
          session,
          model: activeRun.model,
          ...(enabledOpenWaggleExtensionPackagePaths
            ? { enabledOpenWaggleExtensionPackagePaths }
            : {}),
        })
        .pipe(
          Effect.flatMap((result) =>
            Effect.gen(function* () {
              const existingTree = yield* sessionRepo.getTree(
                activeRun.sessionId,
                BOUNDED_TOOL_OUTPUT,
              )
              const sessionSnapshot = appendDurableAgentLoopEvents({
                snapshot: result.sessionSnapshot,
                events: [],
                runId: activeRun.runId,
                existingNodes: existingTree?.nodes ?? [],
              })
              yield* sessionRepo.persistSnapshot({
                sessionId: activeRun.sessionId,
                nodes: sessionSnapshot.nodes,
                activeNodeId: sessionSnapshot.activeNodeId,
                ...(sessionSnapshot.piProjection === undefined
                  ? {}
                  : { piProjection: sessionSnapshot.piProjection }),
                piSessionId: result.piSessionId,
                ...(result.piSessionFile === undefined
                  ? {}
                  : { piSessionFile: result.piSessionFile }),
              })
            }),
          ),
          Effect.catch((error) =>
            Effect.sync(() => {
              logger.warn('Failed to reconcile interrupted active run snapshot', {
                sessionId: activeRun.sessionId,
                runId: activeRun.runId,
                error: formatErrorMessage(error),
              })
            }),
          ),
        )

      yield* sessionRepo.markActiveRunInterrupted(identity)
    }
  })
}

export function dismissInterruptedAgentRun(input: ActiveRunIdentity) {
  return Effect.gen(function* () {
    const sessionRepo = yield* SessionRepository
    yield* sessionRepo.clearActiveRun(input)
  })
}

/**
 * Runs it. Built on run, so a Run's activity is tracked only once the Run starts, and an Effect
 * that never runs leaves nothing to dispose.
 */
export function executeAgentRun(input: AgentRunInput) {
  return Effect.suspend(() => executeAgentRunNow(input))
}
