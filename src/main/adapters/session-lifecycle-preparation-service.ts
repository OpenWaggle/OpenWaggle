import * as SqlClient from 'effect/sql/SqlClient'
import { isChatLifecycleCommand } from '@shared/types/session-lifecycle'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { SessionLifecyclePreparationError } from '../errors'
import { AgentKernelService, type AgentKernelServiceShape } from '../ports/agent-kernel-service'
import { ProviderService, type ProviderServiceShape } from '../ports/provider-service'
import {
  type PreparedSessionLifecycleAttempt,
  type PrepareSessionLifecycleInput,
  SessionLifecyclePreparationService,
} from '../ports/session-lifecycle-preparation-service'
import {
  ThinkingLevelDefaultService,
  type ThinkingLevelDefaultServiceShape,
} from '../ports/thinking-level-default-service'
import { SettingsService, type SettingsServiceShape } from '../services/settings-service'
import {
  deriveChildCapabilities,
  reduceAuthorizationCeiling,
  resolveLifecycleExecutionContext,
  resolveLifecycleSessionCapabilities,
} from './session-lifecycle-execution-profile'
import {
  chatFolderWorkspacePlan,
  makeChatFolder,
  provisionedChatFolder,
  removeEmptyChatFolder,
  removeUncommittedChatFolder,
} from './session-lifecycle-chat-folder'
import {
  prepareForkWhenForking,
  recordPreparedSessionFile,
} from './session-lifecycle-fork-preparation'
import {
  projectModelAvailability,
  resolveSessionModels,
} from './session-lifecycle-model-enforcement'
import {
  defaultThinkingLevel,
  lifecycleAgentToggles,
  loadLifecyclePolicy,
} from './session-lifecycle-preparation-policy'
import { lifecyclePreparationError } from './session-lifecycle-refusal'
import {
  lifecycleRootForCommand,
  prepareLifecycleWorkspacePlan,
} from './session-lifecycle-workspace-plan'
import { withFileSystem } from '../platform/platform-file-errors'

/** Removes `file` if it is there; a failure is a defect, as the `rm` this replaced made it. */
function removeFile(file: string) {
  return Effect.promise(() => withFileSystem((fs) => fs.remove(file, { force: true })))
}

function preparationError(operation: string, cause: unknown) {
  return new SessionLifecyclePreparationError({ operation, cause })
}

function deletePreparationAttempt(sql: SqlClient.SqlClient, attemptId: string) {
  return sql`DELETE FROM session_lifecycle_preparation_attempts WHERE attempt_id = ${attemptId}`.pipe(
    Effect.asVoid,
  )
}

function recordPreparationAttempt(
  sql: SqlClient.SqlClient,
  input: { readonly attemptId: string; readonly sessionId: string; readonly createdAt: number },
) {
  return sql`
    INSERT INTO session_lifecycle_preparation_attempts (
      attempt_id, session_id, pi_session_file, created_at, updated_at
    ) VALUES (
      ${input.attemptId}, ${input.sessionId}, ${null}, ${input.createdAt}, ${input.createdAt}
    )
  `
}

function cleanupFailedPreparation(
  sql: SqlClient.SqlClient,
  attemptId: string,
  piSessionFile: string | undefined,
) {
  if (!piSessionFile) return deletePreparationAttempt(sql, attemptId)
  return removeFile(piSessionFile).pipe(
    Effect.flatMap(() => deletePreparationAttempt(sql, attemptId)),
    Effect.catch(() =>
      sql`
        UPDATE session_lifecycle_preparation_attempts
        SET pi_session_file = ${piSessionFile}, updated_at = ${Date.now()}
        WHERE attempt_id = ${attemptId}
      `.pipe(
        Effect.asVoid,
        Effect.catch(() => Effect.void),
      ),
    ),
  )
}

function discardAttempt(sql: SqlClient.SqlClient, attempt: PreparedSessionLifecycleAttempt) {
  return Effect.gen(function* () {
    const file = attempt.session.piSessionFile
    if (file) yield* removeFile(file)
    yield* removeEmptyChatFolder(provisionedChatFolder(attempt.workspacePlan))
    yield* deletePreparationAttempt(sql, attempt.attemptId)
  })
}

function recoverPendingAttempts(sql: SqlClient.SqlClient) {
  return Effect.gen(function* () {
    const rows = yield* sql<{
      readonly attempt_id: string
      readonly session_id: string
      readonly committed_session_id: string | null
      readonly pi_session_file: string | null
    }>`
      SELECT attempts.attempt_id, attempts.session_id, attempts.pi_session_file,
        sessions.id AS committed_session_id
      FROM session_lifecycle_preparation_attempts AS attempts
      LEFT JOIN sessions ON sessions.id = attempts.session_id
      ORDER BY attempts.created_at
    `
    // Recovery runs before the Host serves or starts the services that create Sessions, so no
    // preparation of this Host is in flight while it removes what an unfinished one left.
    for (const row of rows) {
      const file = row.pi_session_file
      if (row.committed_session_id === null) {
        if (file) yield* removeFile(file)
        yield* removeUncommittedChatFolder(sql, row.session_id)
      }
      yield* deletePreparationAttempt(sql, row.attempt_id)
    }
  })
}

function forkAttemptFields(
  forked:
    | {
        readonly result: {
          readonly sessionSnapshot: NonNullable<PreparedSessionLifecycleAttempt['forkSnapshot']>
          readonly editorText?: string
        }
        readonly targetNodeId: string
      }
    | undefined,
) {
  if (!forked) return {}
  return {
    forkSnapshot: forked.result.sessionSnapshot,
    ...(forked.result.editorText ? { forkEditorText: forked.result.editorText } : {}),
    forkSourceNodeId: forked.targetNodeId,
  }
}

interface PreparationDependencies {
  readonly sql: SqlClient.SqlClient
  readonly kernel: AgentKernelServiceShape
  readonly settingsService: SettingsServiceShape
  readonly thinkingLevelDefaults: ThinkingLevelDefaultServiceShape
  readonly providerService: ProviderServiceShape
}

function prepareLifecycleAttempt(
  dependencies: PreparationDependencies,
  input: PrepareSessionLifecycleInput,
) {
  const { sql, kernel, settingsService, thinkingLevelDefaults, providerService } = dependencies
  return Effect.suspend(() => {
    const attemptId = globalThis.crypto.randomUUID()
    let piSessionFile: string | undefined
    let chatFolder: string | undefined
    return Effect.gen(function* () {
      const attemptCreatedAt = Date.now()
      yield* recordPreparationAttempt(sql, {
        attemptId,
        sessionId: input.identities.sessionId,
        createdAt: attemptCreatedAt,
      })
      const command = input.request.command
      // A Chat, and a Worker joining a Chat's Hive, read settings at the Chat folder (ADR 0076).
      const root = isChatLifecycleCommand(command)
        ? {
            rootPath: yield* makeChatFolder(command, input.identities.sessionId, (folder) => {
              chatFolder = folder
            }),
            chat: true,
          }
        : yield* lifecycleRootForCommand(sql, command)
      const projectPath = root.rootPath
      const settings = yield* settingsService.get()
      const { policy, ...projectDefaults } = yield* loadLifecyclePolicy(settings, projectPath)
      const { parent, definition } = yield* resolveLifecycleExecutionContext(
        sql,
        projectPath,
        input.request.command,
        input.callerId,
        yield* lifecycleAgentToggles(settings.agentDefinitionTogglesByProject, projectPath),
      )
      const plan = isChatLifecycleCommand(command)
        ? chatFolderWorkspacePlan(input.identities.workspaceId, projectPath)
        : yield* prepareLifecycleWorkspacePlan(sql, input, root, definition)
      const { profile, forkModelId } = yield* resolveSessionModels({
        command,
        parent,
        definition,
        thinkingLevel: yield* defaultThinkingLevel(thinkingLevelDefaults),
        settings,
        projectPath,
        ...projectDefaults,
        isModelAvailable: projectModelAvailability(providerService, projectPath),
      })
      const forked = yield* prepareForkWhenForking({
        sql,
        kernel,
        command,
        callerId: input.callerId,
        forkModelId,
        attemptId,
        onForkFile: (file) => {
          piSessionFile = file
        },
      })
      const piSession = forked?.result ?? (yield* kernel.createSession({ projectPath }))
      piSessionFile = piSession.piSessionFile
      yield* recordPreparedSessionFile(sql, attemptId, piSession.piSessionFile)
      const derivedCapabilities = deriveChildCapabilities(input, profile)
      const sessionCapabilities = resolveLifecycleSessionCapabilities({
        command,
        profile,
        ...(input.callerCapabilities ? { callerCapabilities: input.callerCapabilities } : {}),
      })
      // The resolved restriction replaces any the profile inherited; none means the default.
      const { sessionCapabilities: _inherited, ...unrestrictedProfile } = profile
      return {
        attemptId,
        session: {
          sessionId: input.identities.sessionId,
          piSessionId: piSession.piSessionId,
          ...(piSession.piSessionFile ? { piSessionFile: piSession.piSessionFile } : {}),
        },
        workspacePlan: plan,
        executionSnapshot: {
          profile: {
            ...unrestrictedProfile,
            ...(sessionCapabilities ? { sessionCapabilities } : {}),
          },
          ...(definition ? { resolvedAgentSnapshot: definition } : {}),
          authorizationCeiling: reduceAuthorizationCeiling(
            'yolo',
            input.callerAuthorizationCeiling,
            parent?.authorizationCeiling,
            definition?.authorizationMode,
          ),
        },
        ...(derivedCapabilities ? { derivedCapabilities } : {}),
        parentConcurrencyLimit: policy.parentConcurrencyLimit,
        hostRunCeiling: policy.hostRunCeiling,
        ...forkAttemptFields(forked),
      } satisfies PreparedSessionLifecycleAttempt
    }).pipe(
      Effect.onExit((exit) =>
        exit._tag === 'Success'
          ? Effect.void
          : cleanupFailedPreparation(sql, attemptId, piSessionFile).pipe(
              Effect.andThen(removeEmptyChatFolder(chatFolder)),
              Effect.catch(() => Effect.void),
            ),
      ),
    )
  }).pipe(
    Effect.mapError((cause) =>
      cause instanceof SessionLifecyclePreparationError
        ? cause
        : lifecyclePreparationError('prepare-session-lifecycle', cause),
    ),
  )
}

export const SessionLifecyclePreparationServiceLive = Layer.effect(
  SessionLifecyclePreparationService,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const kernel = yield* AgentKernelService
    const settingsService = yield* SettingsService
    const thinkingLevelDefaults = yield* ThinkingLevelDefaultService
    const providerService = yield* ProviderService
    return SessionLifecyclePreparationService.of({
      prepare: (input) =>
        prepareLifecycleAttempt(
          { sql, kernel, settingsService, thinkingLevelDefaults, providerService },
          input,
        ),
      discard: ({ attempt }) =>
        discardAttempt(sql, attempt).pipe(
          Effect.mapError((cause) => preparationError('discard-session-lifecycle-attempt', cause)),
        ),
      commit: ({ attempt }) =>
        deletePreparationAttempt(sql, attempt.attemptId).pipe(
          Effect.mapError((cause) => preparationError('commit-session-lifecycle-attempt', cause)),
        ),
      recoverPending: recoverPendingAttempts(sql).pipe(
        Effect.mapError((cause) => preparationError('recover-session-lifecycle-attempts', cause)),
      ),
    })
  }),
)
