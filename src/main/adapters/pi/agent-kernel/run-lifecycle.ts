import type { AgentSession } from '@earendil-works/pi-coding-agent'
import { isChatSession } from '@shared/domain/chat-session'
import type { Message } from '@shared/types/agent'
import type { ThinkingLevel } from '@shared/types/settings'
import { clampThinkingLevel } from '@shared/utils/thinking-levels'
import { resolveEffectiveAuthorizationMode } from '../../../application/agent-authorization-mode'
import type { AgentKernelRunInput, AgentKernelRunResult } from '../../../ports/agent-kernel-service'
import { createRunShellCredential } from '../../../services/source-control/run-shell-provider-credential'
import type { PiProjectionBase } from '../../../store/session-details/pi-projection-base'
import { getPiModelAvailableThinkingLevels, type PiModel } from '../pi-provider-catalog'
import { extractPiAssistantTerminalError, getPiAssistantStopReason } from '../pi-run-result'
import { disposeOpenWagglePiSession } from '../pi-session-lifecycle'
import {
  notePiRunProjectDefaultForUsageStatistics,
  withUsageStatisticsAccessMode,
} from '../pi-usage-statistics'
import { installIdleCompaction } from './idle-compaction-install'
import { notifyModelFallback, type PiInteractionUiContextInput } from './interaction-ui-context'
import { type PiEntryNodeIds, piEntryNodeIds } from './pi-entry-node-ids'
import { idleCacheWarming } from './pi-idle-cache-warming'
import {
  abortPreCancelledRun,
  createAbortListener,
  runPiOperationWithinAbortGrace,
} from './pi-run-abort'
import { createPiRunControl } from './pi-run-control'
import { createPiSessionForRun } from './pi-run-session'
import {
  buildFailedRunAfterSettlement,
  buildFailedSubscribedRunResult,
  capturePiMessageBoundary,
  collectPiMessagesAfterBoundary,
  collectSettledPiMessages,
} from './run-lifecycle-failure'
import { readRunProjectionBase } from './run-projection-base'
import {
  createIsolatedPiProjectRuntime,
  createPiProjectModelRuntimeWithoutOpenWaggleExtensions,
} from './runtime-extension-isolation'
import { createSessionManagerForSession, sessionRootPath } from './session-manager'
import { projectPiSessionSnapshot } from './session-projection'
import {
  createRunProviderRateLimits,
  type RunProviderRateLimits,
} from '../provider-rate-limit/provider-rate-limit-extension'
import { piSessionFileField } from './pi-session-file-field'
import {
  type CreatePiRunSessionRuntimeInput,
  runtimeIsolationOptions,
} from './run-session-runtime-input'

export { promptPiSession } from './run-prompt'
export { runSystemPromptAppendices } from './run-session-runtime-input'

export interface PiRunSessionRuntime {
  readonly model: PiModel
  readonly session: AgentSession
  /** The provider whose rate limit Pi's pending retry waits for; the Run's listener reads it. */
  readonly retryRateLimitedBy: () => string | undefined
}

function exposePiRunControl(
  input: CreatePiRunSessionRuntimeInput,
  runtime: { readonly model: PiModel; readonly modelFallbackMessage?: string },
  session: AgentSession,
  openWaggleUi: PiInteractionUiContextInput,
  rateLimits: RunProviderRateLimits,
) {
  rateLimits.attach(() => session.settingsManager)
  notifyModelFallback(openWaggleUi, input, runtime.modelFallbackMessage)
  input.onControlAvailable?.(
    createPiRunControl(session, input.signal, {
      routeThroughInputHook: input.steeringInputHook === true,
    }),
  )
  const result: PiRunSessionRuntime = {
    model: runtime.model,
    session,
    retryRateLimitedBy: rateLimits.retryRateLimitedBy,
  }
  return result
}

/** A Run starts with the Session thinking level, clamped to the model the Run uses. */
function resolvePiRuntimeThinkingLevel(
  model: PiModel,
  sessionThinkingLevel: ThinkingLevel | undefined,
) {
  return sessionThinkingLevel
    ? clampThinkingLevel(sessionThinkingLevel, getPiModelAvailableThinkingLevels(model))
    : undefined
}

export async function createPiRunSessionRuntime(
  input: CreatePiRunSessionRuntimeInput & {
    /**
     * The Run's rate-limit extension, when the caller's other extensions read it (the classic
     * Run's usage-limit pause reads its exact resets, #735); otherwise created here.
     */
    readonly rateLimits?: RunProviderRateLimits
  },
) {
  // Before the Pi file opens; with the mode this Run's runtime resolves, Pi's settings included.
  await idleCacheWarming.prepareRun(input.session.id)
  // Not awaited: Usage statistics never delay a Run. Authorization state belongs to the
  // repository, so this is the Session's project, not the run cwd.
  void notePiRunProjectDefaultForUsageStatistics(input.runId, input.session.projectPath)
  // Every Run honours its provider's rate-limit wait and shares it with the Host's other Runs.
  const rateLimits =
    input.rateLimits ??
    createRunProviderRateLimits({
      onEvent: input.onEvent,
      model: input.modelReference,
    })
  const runtimeOptions = runtimeIsolationOptions({
    ...input,
    extensionFactories: [...(input.extensionFactories ?? []), rateLimits.extension],
  })
  const selectedRuntime = await createIsolatedPiProjectRuntime({
    operation: 'Pi run session initialization',
    extensionIsolation: input,
    options: runtimeOptions,
  })
  const sessionManager = await createSessionManagerForSession(input.session, input.projectPath)
  const openWaggleUi = {
    sessionId: input.session.id,
    runId: input.runId,
    // Deliberately the session's project, not `input.projectPath`: the latter is the run cwd, which
    // for a worktree session is the worktree. Authorization state belongs to the repository.
    authorizationProjectPath: input.session.projectPath,
    resolveAuthorizationMode: withUsageStatisticsAccessMode(input.runId, () =>
      resolveEffectiveAuthorizationMode(
        input.session.id,
        input.runAuthorizationOverride,
        input.authorityCallerId,
      ),
    ),
    signal: input.signal,
    onEvent: input.onEvent,
  }
  // The Run's working path, a worktree's included, has the repository's remote.
  const shellCredential = createRunShellCredential({
    workingPath: input.projectPath,
    chat: isChatSession(input.session),
  })

  try {
    const thinkingLevel = resolvePiRuntimeThinkingLevel(
      selectedRuntime.runtime.model,
      input.session.executionThinkingLevel,
    )
    const { session } = await createPiSessionForRun({
      projectRoot: sessionRootPath(input.session),
      workspacePath: input.projectPath,
      services: selectedRuntime.runtime.services,
      model: selectedRuntime.runtime.model,
      sessionManager,
      ...(thinkingLevel ? { thinkingLevel } : {}),
      openWaggleUi,
      ...(input.preparedEnvironment ? { preparedEnvironment: input.preparedEnvironment } : {}),
      ...(input.scratchDirectory ? { scratchDirectory: input.scratchDirectory } : {}),
      shellCredential,
    })
    installIdleCompaction(input.session.id, session)

    return exposePiRunControl(input, selectedRuntime.runtime, session, openWaggleUi, rateLimits)
  } catch (error) {
    if (selectedRuntime.enabledOpenWaggleExtensionPackagePaths.length === 0) {
      throw error
    }

    const fallbackRuntime =
      await createPiProjectModelRuntimeWithoutOpenWaggleExtensions(runtimeOptions)
    const thinkingLevel = resolvePiRuntimeThinkingLevel(
      fallbackRuntime.model,
      input.session.executionThinkingLevel,
    )
    const { session } = await createPiSessionForRun({
      projectRoot: sessionRootPath(input.session),
      workspacePath: input.projectPath,
      services: fallbackRuntime.services,
      model: fallbackRuntime.model,
      sessionManager,
      ...(thinkingLevel ? { thinkingLevel } : {}),
      openWaggleUi,
      ...(input.preparedEnvironment ? { preparedEnvironment: input.preparedEnvironment } : {}),
      ...(input.scratchDirectory ? { scratchDirectory: input.scratchDirectory } : {}),
      shellCredential,
    })

    return exposePiRunControl(input, fallbackRuntime, session, openWaggleUi, rateLimits)
  }
}

function buildSuccessfulRunResult(input: {
  readonly session: AgentSession
  readonly nodeIds: PiEntryNodeIds
  readonly projectionBase: PiProjectionBase | null
  readonly newMessages: readonly Message[]
  readonly appended: readonly unknown[]
  readonly aborted: boolean
}) {
  const terminalError = extractPiAssistantTerminalError(input.appended)
  const stopReason = getPiAssistantStopReason(input.appended)

  return {
    newMessages: input.newMessages,
    piSessionId: input.session.sessionId,
    ...piSessionFileField(input.session.sessionFile),
    sessionSnapshot: projectPiSessionSnapshot(input.session, input.nodeIds, input.projectionBase),
    ...(stopReason === 'aborted' || input.aborted ? { aborted: true } : {}),
    ...(terminalError ? { terminalError } : {}),
  } satisfies AgentKernelRunResult
}

export async function runSubscribedPiOperation(input: {
  readonly runInput: AgentKernelRunInput
  readonly session: AgentSession
  readonly unsubscribe: () => void
  readonly abortWarning: string
  readonly preAbortWarning: string
  readonly operation: () => Promise<void>
  readonly buildErrorMessages: (appended: readonly unknown[]) => readonly Message[]
  readonly buildSuccessMessages: (appended: readonly unknown[]) => readonly Message[]
}) {
  const abortListener = createAbortListener(input.session, input.abortWarning)
  let operationAborted = false
  let settlementAttempted = false

  if (input.runInput.signal.aborted) {
    const result = await abortPreCancelledRun(
      input.session,
      piEntryNodeIds(input.runInput.session),
      input.preAbortWarning,
    )
    input.unsubscribe()
    await disposeOpenWagglePiSession(input.session)
    return result
  }

  const messageBoundary = capturePiMessageBoundary(input.session)
  input.runInput.signal.addEventListener('abort', abortListener, { once: true })

  try {
    const operationOutcome = await runPiOperationWithinAbortGrace({
      operation: input.operation,
      signal: input.runInput.signal,
      session: input.session,
    })

    operationAborted = input.runInput.signal.aborted
    input.runInput.signal.removeEventListener('abort', abortListener)

    settlementAttempted = true
    // An abandoned operation is still in Pi's post-loop work, so Pi would not settle in time.
    const appended =
      operationOutcome.status === 'abandoned'
        ? collectPiMessagesAfterBoundary(input.session, messageBoundary)
        : await collectSettledPiMessages(input.session, messageBoundary)

    if (operationOutcome.status === 'failed') {
      return buildFailedSubscribedRunResult({
        session: input.session,
        runInput: input.runInput,
        appended,
        operationAborted,
        error: operationOutcome.error,
        buildErrorMessages: input.buildErrorMessages,
      })
    }

    return buildSuccessfulRunResult({
      session: input.session,
      nodeIds: piEntryNodeIds(input.runInput.session),
      projectionBase: await readRunProjectionBase(
        input.runInput.session,
        input.session.sessionFile,
      ),
      newMessages: input.buildSuccessMessages(appended),
      appended,
      aborted: operationAborted,
    })
  } catch (error) {
    return await buildFailedRunAfterSettlement({
      session: input.session,
      runInput: input.runInput,
      messageBoundary,
      operationAborted,
      settlementAttempted,
      error,
      buildErrorMessages: input.buildErrorMessages,
    })
  } finally {
    input.runInput.signal.removeEventListener('abort', abortListener)
    input.unsubscribe()
    await idleCacheWarming.settle(input.runInput.session.id, input.session, {
      aborted: input.runInput.signal.aborted,
    })
  }
}
