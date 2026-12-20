/**
 * WaggleRunService — application-layer coordination for waggle mode execution.
 *
 * Waggle runs are Pi-native turns over the same canonical Pi session as standard
 * mode. This service owns product-shell semantics (validation, branch/run state,
 * stream forwarding, persistence) and delegates turn sequencing to Pi-native
 * Waggle package logic through AgentKernelService.
 */
import { safeDecodeUnknown } from '@shared/schema'
import { waggleConfigSchema } from '@shared/schemas/waggle'
import type { AgentSendPayload, HydratedAgentSendPayload } from '@shared/types/agent'
import type { WorktreeLaunchProgress } from '@shared/types/background-run'
import type { SessionId, SupportedModelId } from '@shared/types/brand'
import type { SessionDetail } from '@shared/types/session'
import type { AgentTransportEvent } from '@shared/types/stream'
import type { WaggleConfig, WaggleStreamMetadata, WaggleTurnEvent } from '@shared/types/waggle'
import * as Effect from 'effect/Effect'
import { FileConflictTracker } from '../agent/file-conflict-tracker'
import {
  type AgentKernelRunControl,
  type AgentKernelRunInput,
  AgentKernelService,
} from '../ports/agent-kernel-service'
import { SessionProjectionRepository } from '../ports/session-projection-repository'
import { BOUNDED_TOOL_OUTPUT, SessionRepository } from '../ports/session-repository'
import { SettingsService } from '../services/settings-service'
import {
  appendDurableAgentLoopEvents,
  type DurableAgentLoopEvent,
  isDurableAgentLoopEvent,
} from './agent-run/agent-loop-events'
import { trackRunActivity } from './agent-run/run-activity'
import { createWorktreeLaunchEventCollector } from './agent-run/worktree-launch-event'
import { resolveLatestAssistantNodeId } from './agent-run-service'
import { listRuntimeEnabledOpenWaggleExtensionPackagePaths } from './extension-runtime-service'
import { waggleRunMemory } from './memory/run-memory'
import { loadSessionForRun } from './pi-session-projection-refresh'
import { assignSessionTitleFromUserText, hydratePayloadAttachments } from './run-handler-utils'
import { mapPersistedRunResourceNodes } from './session-resource-node-mapping'
import { extractFilePath, logWaggleStart } from './waggle-run/metadata'
import {
  configRequiresInheritedModel,
  resolveInitialWaggleRuntimeModel,
  resolveWaggleRunModels,
} from './waggle-run/models'
import {
  createWaggleSuccessOutcome,
  recoverWaggleRunFailure,
  waggleNoInheritedModelOutcome,
  waggleNoProjectOutcome,
  waggleSessionNotFoundOutcome,
  waggleValidationErrorOutcome,
} from './waggle-run/outcome'
import { persistWaggleSnapshot } from './waggle-run/persistence'
import { loadPersistedWaggleNodes } from './waggle-run/resource-provenance'
import {
  clearDurableWaggleActiveRun,
  recordDurableWaggleRun,
  resolveWaggleBranchId,
  type WaggleActiveRunIdentity,
} from './waggle-run/runtime-state'
import {
  toWaggleKernelExecutionContext,
  type WaggleExecutionContext,
} from './waggle-run-execution-context'

export interface WaggleRunInput extends Partial<WaggleExecutionContext> {
  readonly sessionId: SessionId
  readonly runId: string
  readonly payload: AgentSendPayload
  readonly hydratedAttachments?: HydratedAgentSendPayload['attachments']
  readonly model: SupportedModelId
  readonly config: WaggleConfig
  readonly signal: AbortSignal
  readonly onEvent: (event: AgentTransportEvent, meta: WaggleStreamMetadata) => void
  readonly onTurnEvent: (event: WaggleTurnEvent) => void
  readonly onWorktreeLaunch?: (progress: WorktreeLaunchProgress) => void
  readonly onRunPrepared?: (runtimeModel: SupportedModelId) => void
  readonly onControlAvailable?: (control: AgentKernelRunControl) => void
  readonly onTitleAssigned?: (title: string) => void
}

interface PreparedWaggleRun {
  readonly assignedTitle?: string
  readonly hydratedPayload: HydratedAgentSendPayload
  readonly inheritedModel: SupportedModelId
  readonly runtimeModel: SupportedModelId
  readonly compactionThresholdPercent: number
  readonly session: SessionDetail
  /** What the kernel loads for this project: skill toggles, extension packages and Memory. */
  readonly projectResources: Pick<
    AgentKernelRunInput,
    'skillToggles' | 'enabledOpenWaggleExtensionPackagePaths' | 'memory'
  >
}

function prepareWaggleRun(input: WaggleRunInput) {
  return Effect.gen(function* () {
    if (!safeDecodeUnknown(waggleConfigSchema, input.config).success) {
      return { ok: false as const, outcome: waggleValidationErrorOutcome() }
    }
    if (configRequiresInheritedModel(input.config) && !input.model.trim()) {
      return { ok: false as const, outcome: waggleNoInheritedModelOutcome() }
    }

    const settingsService = yield* SettingsService
    const settings = yield* settingsService.get()
    const session = yield* loadSessionForRun(input.sessionId)
    if (!session) return { ok: false as const, outcome: waggleSessionNotFoundOutcome() }
    if (!session.projectPath) return { ok: false as const, outcome: waggleNoProjectOutcome() }

    const models = yield* resolveWaggleRunModels({ ...input, session, settings })
    if (!models.ok) return { ok: false as const, outcome: models.outcome }

    const assignedTitle = yield* assignPreparedTitle(input, session)
    const hydratedPayload: HydratedAgentSendPayload = {
      ...input.payload,
      attachments:
        input.hydratedAttachments ??
        (yield* Effect.promise(() => hydratePayloadAttachments(input.payload.attachments))),
    }
    const enabledOpenWaggleExtensionPackagePaths =
      yield* listRuntimeEnabledOpenWaggleExtensionPackagePaths(session.projectPath)
    const skillToggles = settings.skillTogglesByProject[session.projectPath]

    return {
      ok: true as const,
      value: {
        ...(assignedTitle === undefined ? {} : { assignedTitle }),
        hydratedPayload,
        inheritedModel: models.inheritedModel,
        runtimeModel: resolveInitialWaggleRuntimeModel({
          config: input.config,
          selectedModel: models.inheritedModel,
        }),
        compactionThresholdPercent: settings.compactionThresholdPercent,
        session,
        projectResources: {
          ...(skillToggles === undefined ? {} : { skillToggles }),
          enabledOpenWaggleExtensionPackagePaths,
          ...(yield* waggleRunMemory(settings, session, input.agentMemoryOff === true)),
        },
      },
    }
  })
}

function assignPreparedTitle(input: WaggleRunInput, session: SessionDetail) {
  return Effect.gen(function* () {
    const title = yield* assignSessionTitleFromUserText(input.sessionId, session, {
      text: input.payload.text,
      attachments: input.payload.attachments,
      model: input.model,
    })
    if (title) yield* Effect.sync(() => input.onTitleAssigned?.(title))
    return title ?? undefined
  })
}

function runPreparedWaggle(
  input: WaggleRunInput,
  prepared: PreparedWaggleRun,
  setActiveRunIdentity: (identity: WaggleActiveRunIdentity) => void,
  markReachedAgent: () => void,
  observeActivity: (event: AgentTransportEvent) => void,
) {
  return Effect.gen(function* () {
    const sessionRepo = yield* SessionRepository
    const sessionProjectionRepo = yield* SessionProjectionRepository
    const initialTree = yield* sessionRepo.getTree(input.sessionId, BOUNDED_TOOL_OUTPUT)
    const branchId = resolveWaggleBranchId({ sessionId: input.sessionId, tree: initialTree })

    yield* recordDurableWaggleRun({
      branchId,
      run: input,
      runtimeModel: prepared.runtimeModel,
      sessionRepo,
    })
    setActiveRunIdentity({ sessionId: input.sessionId, runId: input.runId })
    yield* Effect.sync(() => input.onRunPrepared?.(prepared.runtimeModel))
    logWaggleStart(input)

    const conflictTracker = new FileConflictTracker()
    const durableAgentLoopEvents: DurableAgentLoopEvent[] = []
    const worktreeLaunchEvents = createWorktreeLaunchEventCollector()
    const agentKernel = yield* AgentKernelService
    const result = yield* agentKernel.run({
      session: prepared.session,
      runId: input.runId,
      payload: prepared.hydratedPayload,
      model: prepared.runtimeModel,
      ...toWaggleKernelExecutionContext(input),
      compactionThresholdPercent: prepared.compactionThresholdPercent,
      signal: input.signal,
      ...(input.onControlAvailable ? { onControlAvailable: input.onControlAvailable } : {}),
      ...prepared.projectResources,
      onEvent: () => undefined,
      onWorktreeLaunch: (progress) => {
        input.onWorktreeLaunch?.(progress)
        worktreeLaunchEvents.record(progress)
      },
      waggle: {
        config: input.config,
        inheritedModel: prepared.inheritedModel,
        onWaggleEvent: (event, meta) => {
          observeActivity(event)
          if (isDurableAgentLoopEvent(event)) {
            durableAgentLoopEvents.push(event)
          }
          input.onEvent(event, meta)
          if (event.type !== 'tool_execution_end') return
          if (event.toolName !== 'write' && event.toolName !== 'edit') return

          const filePath = extractFilePath(event.args)
          if (!filePath) return

          const warning = conflictTracker.recordModification(
            filePath,
            meta.agentIndex,
            input.config.agents,
            meta.turnNumber,
          )
          if (warning) input.onTurnEvent({ type: 'file-conflict', warning })
        },
        onTurnEvent: input.onTurnEvent,
      },
    })

    // The agent took the turn: see recoverWaggleRunFailure for why a later failure is not a refused send.
    const reachedAgent = result.aborted !== true && result.newMessages.length > 0
    if (reachedAgent) markReachedAgent()
    const worktreeCreatedEvent = worktreeLaunchEvents.createdEvent()
    if (reachedAgent && worktreeCreatedEvent) {
      durableAgentLoopEvents.unshift(worktreeCreatedEvent)
    }
    const existingTree = yield* sessionRepo.getTree(input.sessionId, BOUNDED_TOOL_OUTPUT)
    const sessionSnapshot = appendDurableAgentLoopEvents({
      snapshot: result.sessionSnapshot,
      events: durableAgentLoopEvents,
      runId: input.runId,
      existingNodes: existingTree?.nodes ?? [],
    })

    yield* persistWaggleSnapshot({
      sessionId: input.sessionId,
      result,
      snapshot: sessionSnapshot,
      waggleConfig: input.config,
    })

    const saved = yield* loadPersistedWaggleNodes(sessionRepo, input, existingTree)
    const anchorNodeId = resolveLatestAssistantNodeId(sessionSnapshot.nodes, saved.tree?.nodes)
    if (anchorNodeId) {
      yield* sessionProjectionRepo.setTurnCheckpointAnchor(
        input.sessionId,
        input.runId,
        anchorNodeId,
      )
    }

    const resources = mapPersistedRunResourceNodes(saved.addedNodes)

    if (result.aborted || input.signal.aborted) {
      input.onTurnEvent({ type: 'collaboration-stopped', reason: 'User cancelled' })
      return {
        outcome: 'aborted' as const,
        ...(resources.resourceMessages.length > 0 ? resources : {}),
        ...(prepared.assignedTitle ? { assignedTitle: prepared.assignedTitle } : {}),
      }
    }

    return createWaggleSuccessOutcome({
      sessionId: input.sessionId,
      result,
      resources,
      ...(prepared.assignedTitle ? { assignedTitle: prepared.assignedTitle } : {}),
    })
  })
}

function executeWaggleRunNow(input: WaggleRunInput) {
  let activeRunIdentity: WaggleActiveRunIdentity | null = null
  // Whether the agent took the turn: a failure after that point is not a refused send.
  let reachedAgent = false
  // `turns` and `status` report the Run's live progress while it is active (#667).
  const activity = trackRunActivity(input.runId)

  return Effect.gen(function* () {
    const prepared = yield* prepareWaggleRun(input)
    if (!prepared.ok) return prepared.outcome
    return yield* runPreparedWaggle(
      input,
      prepared.value,
      (identity) => {
        activeRunIdentity = identity
      },
      () => {
        reachedAgent = true
      },
      activity.observe,
    )
  }).pipe(
    /*
     * Recovered into a value, as the classic path does.
     *
     * Without this a kernel failure - a session whose worktree has gone, a failed `worktree add`, a provider
     * error - failed the Effect, so the invoke rejected and the caller was told nothing about *why*: it could not
     * tell a refusal it should report from a turn that ran and then failed. The two need opposite handling for
     * work submitted alongside the message, which is why the classic path has reported this since round twelve.
     */
    Effect.catch((error) =>
      recoverWaggleRunFailure({ error, input, reachedAgent: () => reachedAgent }),
    ),
    Effect.ensuring(clearDurableWaggleActiveRun(() => activeRunIdentity)),
    Effect.ensuring(Effect.sync(activity.dispose)),
  )
}

export type WaggleRunResult = Effect.Success<ReturnType<typeof executeWaggleRun>>

// Built on run: an Effect that never runs tracks no activity it would leave behind.
export const executeWaggleRun = (input: WaggleRunInput) =>
  Effect.suspend(() => executeWaggleRunNow(input))
