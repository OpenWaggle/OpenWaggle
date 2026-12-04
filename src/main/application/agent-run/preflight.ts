import type { SessionDetail } from '@shared/types/session'
import * as Effect from 'effect/Effect'
import { makeErrorInfo } from '../../agent/error-classifier'
import { agentDefinitionTogglesForProject } from '../../agents/agent-definition-toggle-settings'
import { SettingsService } from '../../services/settings-service'
import { invokesExtensionCommand } from '../agent-extension-commands'
import { listRuntimeEnabledOpenWaggleExtensionPackagePaths } from '../extension-runtime-service'
import { loadSessionForRun } from '../pi-session-projection-refresh'
import { assignSessionTitleFromUserText, sessionTitleOwed } from '../run-handler-utils'
import { sessionModelProviderRefusal } from '../project-provider-restriction'
import { isSessionModelRunnable } from '../session-model-availability'
import type { AgentRunInput, AgentRunResult } from './types'

interface AgentRunPreflightSuccess {
  readonly ok: true
  readonly session: SessionDetail
  readonly compactionThresholdPercent: number
  readonly chatInstructions?: string
  readonly assignedTitle?: string
  readonly skillToggles?: Record<string, boolean>
  readonly agentDefinitionToggles?: Record<string, boolean>
  readonly enabledOpenWaggleExtensionPackagePaths?: readonly string[]
}

interface AgentRunPreflightFailure {
  readonly ok: false
  readonly result: AgentRunResult
}

export function loadAgentRunPreflight(input: AgentRunInput) {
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
    const enabledOpenWaggleExtensionPackagePaths = session.projectPath
      ? yield* listRuntimeEnabledOpenWaggleExtensionPackagePaths(session.projectPath)
      : undefined
    const agentProjectPath = session.projectPath
    const agentDefinitionToggles = agentProjectPath
      ? yield* Effect.promise(() =>
          agentDefinitionTogglesForProject(
            settings.agentDefinitionTogglesByProject,
            agentProjectPath,
          ),
        )
      : undefined

    return {
      ok: true,
      session,
      compactionThresholdPercent: settings.compactionThresholdPercent,
      ...chatInstructionsOption(settings.chatInstructions),
      ...(assignedTitle ? { assignedTitle } : {}),
      ...(enabledOpenWaggleExtensionPackagePaths ? { enabledOpenWaggleExtensionPackagePaths } : {}),
      ...(session.projectPath && settings.skillTogglesByProject[session.projectPath]
        ? { skillToggles: settings.skillTogglesByProject[session.projectPath] }
        : {}),
      ...(agentDefinitionToggles ? { agentDefinitionToggles } : {}),
    } satisfies AgentRunPreflightSuccess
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
