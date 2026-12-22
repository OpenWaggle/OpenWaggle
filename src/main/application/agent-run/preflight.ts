import type { SessionDetail } from '@shared/types/session'
import { DEFAULT_THINKING_LEVEL, type Settings } from '@shared/types/settings'
import { modelAttachmentLimitError } from '@shared/utils/attachment-limits'
import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import { makeErrorInfo } from '../../agent/error-classifier'
import { agentDefinitionTogglesForProject } from '../../agents/agent-definition-toggle-settings'
import { lastAnsweringModelReference } from '../../domain/session-model-fallback'
import type { AgentKernelRunMemory } from '../../ports/agent-kernel-memory'
import type { AgentKernelUsageLimitPause } from '../../ports/agent-kernel-usage-limit-pause'
import { ProviderService } from '../../ports/provider-service'
import { SessionSettingsRepository } from '../../ports/session-settings-repository'
import type { AgentTransportEvent } from '@shared/types/stream'
import { SettingsService } from '../../services/settings-service'
import { invokesExtensionCommand } from '../agent-extension-commands'
import { listRuntimeEnabledOpenWaggleExtensionPackagePaths } from '../extension-runtime-service'
import { recordMemoryForUsageStatistics } from '../memory/memory-usage-statistics'
import { createNoteMutationApproval } from '../memory/note-mutation-approval'
import { loadRunMemory, type RunMemorySettings } from '../memory/run-memory'
import type { RunToolRecord } from '../memory/run-tool-record'
import { loadSessionForRun } from '../pi-session-projection-refresh'
import { assignSessionTitleFromUserText, sessionTitleOwed } from '../run-handler-utils'
import { sessionModelProviderRefusal } from '../project-provider-restriction'
import { isSessionModelRunnable } from '../session-model-availability'
import { createUsageLimitPause } from '../usage-limit-pause'
import type { AgentRunInput, AgentRunResult } from './types'

interface AgentRunPreflightSuccess {
  readonly ok: true
  readonly session: SessionDetail
  readonly compactionThresholdPercent: number
  readonly chatInstructions?: string
  readonly memory?: AgentKernelRunMemory
  readonly usageLimitPause?: AgentKernelUsageLimitPause
  readonly assignedTitle?: string
  readonly skillToggles?: Record<string, boolean>
  readonly agentDefinitionToggles?: Record<string, boolean>
  readonly enabledOpenWaggleExtensionPackagePaths?: readonly string[]
}

interface AgentRunPreflightFailure {
  readonly ok: false
  readonly result: AgentRunResult
}

/** What the Run's note tools need from the Run itself, for the approval before a save (#622). */
export interface AgentRunMemoryContext {
  /** What the Run has used so far. */
  readonly toolRecord: RunToolRecord
  /** The Run's event stream, the one its transcript records. */
  readonly onEvent: (event: AgentTransportEvent) => void
}

export function loadAgentRunPreflight(input: AgentRunInput, memoryContext: AgentRunMemoryContext) {
  return Effect.gen(function* () {
    const session = yield* loadSessionForRun(input.sessionId)
    if (!session) return sessionNotFound()

    if (!(yield* isSessionModelRunnable(input.model, session))) return invalidModel(input.model)

    const settingsService = yield* SettingsService
    const settings = yield* settingsService.get()
    const providerRefusal = yield* sessionModelProviderRefusal({
      model: input.model,
      session,
      settings,
    }).pipe(Effect.catch((error) => Effect.succeed(error.message)))
    if (providerRefusal !== null) return refusedModel(providerRefusal)
    const attachmentRefusal = yield* sessionAttachmentModelRefusal(input, session)
    if (attachmentRefusal !== null) return refusedAttachmentModel(attachmentRefusal)
    // An extension command is not the user's request: the title waits for the first real prompt.
    // Neither is a Hive wake, whose prompt the Host wrote.
    const invokesCommand =
      sessionTitleOwed(session) &&
      (input.hiveWake === true ||
        (yield* invokesExtensionCommand({ session, model: input.model, payload: input.payload })))
    const assignedTitle = invokesCommand
      ? null
      : yield* assignSessionTitleFromUserText(input.sessionId, session, {
          text: input.payload.text,
          attachments: input.payload.attachments,
          model: input.model,
        })
    if (assignedTitle) {
      yield* Effect.sync(() => input.onTitleAssigned?.(assignedTitle))
    }
    const projectOptions = yield* loadProjectRunOptions(session, settings)
    const memory = yield* runMemoryOption({
      input,
      session,
      settings,
      context: memoryContext,
    })
    // Counting notes reads the store: it runs beside the Run and never delays it.
    yield* Effect.forkDetach(recordMemoryForUsageStatistics(settings))
    const usageLimitPause = yield* usageLimitPauseOption(input, session, memoryContext)

    return {
      ok: true,
      session,
      compactionThresholdPercent: settings.compactionThresholdPercent,
      ...chatInstructionsOption(settings.chatInstructions),
      ...memory,
      ...usageLimitPause,
      ...(assignedTitle ? { assignedTitle } : {}),
      ...projectOptions,
    } satisfies AgentRunPreflightSuccess
  })
}

function loadProjectRunOptions(session: SessionDetail, settings: Settings) {
  return Effect.gen(function* () {
    if (!session.projectPath) return {}
    const enabledOpenWaggleExtensionPackagePaths =
      yield* listRuntimeEnabledOpenWaggleExtensionPackagePaths(session.projectPath)
    const agentDefinitionToggles = yield* Effect.promise(() =>
      agentDefinitionTogglesForProject(
        settings.agentDefinitionTogglesByProject,
        session.projectPath ?? '',
      ),
    )
    const skillToggles = settings.skillTogglesByProject[session.projectPath]
    return {
      enabledOpenWaggleExtensionPackagePaths,
      agentDefinitionToggles,
      ...(skillToggles ? { skillToggles } : {}),
    }
  })
}

/**
 * The Run's Memory (#622), from the Memory page, its Session and who started the Run. A Hive
 * wake of a Chat's Queen is an ordinary Chat Run here.
 */
function runMemoryOption({
  input,
  session,
  settings,
  context,
}: {
  readonly input: AgentRunInput
  readonly session: SessionDetail
  readonly settings: RunMemorySettings & Pick<Settings, 'memoryAskBeforeSaving'>
  readonly context: AgentRunMemoryContext
}) {
  return loadRunMemory({
    settings,
    session,
    worker: input.worker === true,
    scheduledTask: input.scheduledTask !== undefined,
    ...(input.agentMemoryOff ? { agentMemoryOff: true } : {}),
    onProviderNotesRead: context.toolRecord.providerNotesRead,
    approval: createNoteMutationApproval({
      sessionId: input.sessionId,
      runId: input.runId,
      outsideContent: context.toolRecord.outsideContent,
      askEverySave: settings.memoryAskBeforeSaving,
      onEvent: context.onEvent,
      signal: input.signal,
    }),
  }).pipe(Effect.map((memory) => (memory ? { memory } : {})))
}

/**
 * A usage limit or exhausted credits pauses the Run for the person (ADR 0092). Continue makes the
 * picked model the Session's, so a runtime without the Session settings store gives no pause.
 */
function usageLimitPauseOption(
  input: AgentRunInput,
  session: SessionDetail,
  context: AgentRunMemoryContext,
) {
  return Effect.gen(function* () {
    const sessionSettings = yield* Effect.serviceOption(SessionSettingsRepository)
    if (Option.isNone(sessionSettings)) return {}
    const usageLimitPause = yield* createUsageLimitPause({
      sessionId: input.sessionId,
      runId: input.runId,
      projectPath: session.projectPath,
      runModel: input.model,
      thinkingLevel:
        input.thinkingLevel ?? session.executionThinkingLevel ?? DEFAULT_THINKING_LEVEL,
      onEvent: context.onEvent,
      signal: input.signal,
      sessionSettings: sessionSettings.value,
    })
    return { usageLimitPause }
  })
}

/** Only a Chat's opening carries them (ADR 0076); the Pi adapter decides which Run is a Chat. */
function chatInstructionsOption(chatInstructions: string) {
  return chatInstructions.trim() ? { chatInstructions } : {}
}

function sessionNotFound() {
  const errorInfo = makeErrorInfo('session-not-found', 'Session not found')
  const failure: AgentRunPreflightFailure = {
    ok: false,
    result: { outcome: 'not-found', message: errorInfo.userMessage, code: errorInfo.code },
  }
  return failure
}

/** A Run whose model its project's provider restrictions refuse (ADR 0071). */
function refusedModel(message: string) {
  const failure: AgentRunPreflightFailure = {
    ok: false,
    result: { outcome: 'invalid-model', message, code: 'provider-restricted' },
  }
  return failure
}

function sessionAttachmentModelRefusal(input: AgentRunInput, session: SessionDetail) {
  if (input.payload.attachments.length === 0) return Effect.succeed(null)
  return Effect.gen(function* () {
    const providerService = yield* ProviderService
    const lookupModel = (modelId: string) =>
      providerService.getProviderForModel(modelId, session.projectPath).pipe(
        Effect.map((provider) => provider.models.find((candidate) => candidate.id === modelId)),
        Effect.catch(() => Effect.succeed(undefined)),
      )
    const primary = yield* lookupModel(input.model)
    const fallbackId = primary ? undefined : lastAnsweringModelReference(session)
    const resolved = primary ?? (fallbackId ? yield* lookupModel(fallbackId) : undefined)
    if (!resolved) return null
    return modelAttachmentLimitError({
      model: {
        name: resolved.name ?? resolved.modelId,
        ...(resolved.input === undefined ? {} : { input: resolved.input }),
        ...(resolved.inputLimits === undefined ? {} : { inputLimits: resolved.inputLimits }),
      },
      attachments: input.payload.attachments,
      promptText: input.payload.text,
    })
  })
}

function refusedAttachmentModel(message: string) {
  const failure: AgentRunPreflightFailure = {
    ok: false,
    result: { outcome: 'invalid-model', message, code: 'invalid-model' },
  }
  return failure
}

function invalidModel(model: string) {
  const failure: AgentRunPreflightFailure = {
    ok: false,
    result: {
      outcome: 'invalid-model',
      message: `Unknown model: ${model}`,
      code: 'invalid-model',
    },
  }
  return failure
}
