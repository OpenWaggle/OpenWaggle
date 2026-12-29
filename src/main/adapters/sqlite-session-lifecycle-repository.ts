import * as SqlClient from 'effect/sql/SqlClient'
import { canonicalJson } from '@shared/canonical-json'
import { sessionHostRefusal } from '@shared/domain/session-host-refusals'
import { isChatLifecycleCommand } from '@shared/types/session-lifecycle'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { isLocalUserCallerId } from '../domain/session-control/root-session-project-reach'
import { SessionLifecycleRepositoryError } from '../errors'
import {
  SessionLifecycleRepository,
  type SessionLifecycleRepositoryShape,
} from '../ports/session-lifecycle-repository'
import {
  decodeSessionAuthoritySnapshot,
  retargetSynthesizedSessionAuthorityScope,
  workerAuthorityScope,
} from '../session-host/session-authority-snapshot'
import {
  findLifecycleReplay,
  type LifecycleTarget,
  reservedIdempotencyKeyRejection,
  resolveLifecycleTarget,
} from './sqlite-session-lifecycle-admission'
import { copySessionChangeRequestLinks } from './sqlite-session-change-request-link-copy'
import { copySessionIssueLinks } from './sqlite-session-issue-link-copy'
import { lifecycleOutcome } from './sqlite-session-lifecycle-outcome'
import { persistLifecycleSession } from './sqlite-session-lifecycle-persistence'
import {
  lifecycleResponse,
  resolveLifecycleWorkspace,
  storeLifecycleOutcome,
} from './sqlite-session-lifecycle-support'
import { liveSessionAuthorityBlockReason } from './sqlite-session-live-authority'
import { recordAgentMadeSession } from './sqlite-worker-run-admission'

function repositoryError(operation: string, cause: unknown) {
  return new SessionLifecycleRepositoryError({ operation, cause })
}

function targetScopeForRequest(
  request: Parameters<NonNullable<SessionLifecycleRepositoryShape['findReplay']>>[0]['request'],
) {
  const command = request.command
  if (command.operation === 'spawn') return `parent:${command.parentSessionId}`
  if (command.operation === 'fork') return `source:${command.sourceSessionId}`
  if (isChatLifecycleCommand(command)) return 'chat'
  return `project:${command.projectPath}`
}

function sourceSessionId(callerId: string) {
  const prefix = 'session-agent:'
  if (!callerId.startsWith(prefix)) return undefined
  const lastSeparator = callerId.lastIndexOf(':')
  if (lastSeparator <= prefix.length) return undefined
  return callerId.slice(prefix.length, lastSeparator)
}

function resolveAuthorityOrigin(
  sql: SqlClient.SqlClient,
  callerId: string,
  callerAuthorityScope: Parameters<
    SessionLifecycleRepositoryShape['execute']
  >[0]['callerAuthorityScope'],
) {
  const sessionId = sourceSessionId(callerId)
  if (!sessionId) return Effect.succeed({ callerId, scope: callerAuthorityScope })
  return Effect.gen(function* () {
    const rows = yield* sql<{
      readonly authority_origin_caller_id: string
      readonly authority_scope_snapshot_json: string | null
    }>`
      SELECT authority_origin_caller_id, authority_scope_snapshot_json
      FROM session_execution_profiles
      WHERE session_id = ${sessionId}
      LIMIT 1
    `
    const origin = rows[0]
    if (!origin) return { callerId, scope: callerAuthorityScope }
    const snapshot = decodeSessionAuthoritySnapshot(origin.authority_scope_snapshot_json)
    return {
      callerId: origin.authority_origin_caller_id || callerId,
      scope: snapshot?.scope ?? callerAuthorityScope,
    }
  })
}

/**
 * The scope a new Session keeps: a Worker's is narrowed to its project. Only the person, or a
 * Scheduled task acting for them, makes a Chat, and a client profile's scope names projects, so a
 * Session with no project never carries one (ADR 0076). A Chat a Scheduled task launches within
 * limits that reach every project has nothing to narrow; its ceiling and capabilities are stored
 * apart. A fork of a Chat is one too (it makes a Chat folder of its own, `mayMakeChat`), so it takes
 * the same rule. A Worker of a Chat acting for the person keeps none either: the scope its parent's agent
 * was given is the Host's own, not the person's policy, and a Worker's reach comes from its Hive
 * whatever it stores. A Worker a client profile spawns in a Chat's Hive is refused, since its
 * stored scope would have no project to name.
 */
function storedLifecycleAuthorityScope(
  input: Parameters<SessionLifecycleRepositoryShape['execute']>[0],
  target: LifecycleTarget,
  scope: Parameters<SessionLifecycleRepositoryShape['execute']>[0]['callerAuthorityScope'],
  authorityOriginCallerId: string,
) {
  if (!scope) return Effect.succeed(undefined)
  if (target.projectPath === null) {
    const command = input.request.command
    const forThePerson =
      isLocalUserCallerId(authorityOriginCallerId) &&
      (command.operation === 'spawn' ||
        ((isChatLifecycleCommand(command) || command.operation === 'fork') && scope.all === true))
    return forThePerson
      ? Effect.succeed(undefined)
      : Effect.fail(
          repositoryError('chat-authority-scope-unsupported', {
            sessionId: input.session.sessionId,
          }),
        )
  }
  return Effect.succeed(
    input.request.command.operation === 'spawn'
      ? workerAuthorityScope(scope, target.projectPath)
      : scope,
  )
}

function execute(
  sql: SqlClient.SqlClient,
  input: Parameters<SessionLifecycleRepositoryShape['execute']>[0],
) {
  const scope = targetScopeForRequest(input.request)
  const requestJson = canonicalJson(input.request.command)
  return sql
    .withTransaction(
      Effect.gen(function* () {
        const reserved = yield* reservedIdempotencyKeyRejection(sql, input)
        if (reserved) return reserved
        const replay = yield* findLifecycleReplay(sql, input, scope, requestJson)
        if (replay) return replay

        const authorityBlock = yield* liveSessionAuthorityBlockReason(sql, input.callerId)
        if (authorityBlock) {
          const outcome = {
            operation: input.request.command.operation,
            effect: 'rejected' as const,
            ...sessionHostRefusal(authorityBlock),
            retryable: false,
          }
          yield* storeLifecycleOutcome(sql, input, scope, requestJson, outcome)
          return lifecycleResponse(input, false, outcome)
        }

        const resolution = yield* resolveLifecycleTarget(sql, input, scope, requestJson)
        if (resolution.kind === 'rejected') return resolution.response
        const target: LifecycleTarget = resolution.target
        const authorityOrigin = yield* resolveAuthorityOrigin(
          sql,
          input.callerId,
          input.callerAuthorityScope,
        )

        const workspace = yield* resolveLifecycleWorkspace(
          sql,
          input.workspacePlan,
          target.parentSessionId,
          input.now,
        )
        if (workspace.project_path !== target.projectPath) {
          return yield* Effect.fail(
            repositoryError('workspace-project-mismatch', {
              projectPath: target.projectPath,
              workspaceProjectPath: workspace.project_path,
            }),
          )
        }

        const admittedAuthorityScope =
          authorityOrigin.scope && input.initiatingWorkingDirectory
            ? retargetSynthesizedSessionAuthorityScope(
                authorityOrigin.scope,
                input.initiatingWorkingDirectory,
                workspace.working_path,
                authorityOrigin.callerId,
              )
            : authorityOrigin.scope
        const storedAuthorityScope = yield* storedLifecycleAuthorityScope(
          input,
          target,
          admittedAuthorityScope,
          authorityOrigin.callerId,
        )

        const runId = yield* persistLifecycleSession(
          sql,
          input,
          target.projectPath,
          workspace,
          authorityOrigin.callerId,
          storedAuthorityScope,
        )
        yield* copySessionChangeRequestLinks(sql, input.request.command, input.session.sessionId)
        yield* copySessionIssueLinks(sql, input.request.command, input.session.sessionId)
        const outcome = yield* lifecycleOutcome(sql, input, {
          workspaceId: workspace.id,
          authorityOriginCallerId: authorityOrigin.callerId,
          ...(runId === undefined ? {} : { runId }),
          ...(target.parentSessionId === undefined
            ? {}
            : { parentSessionId: target.parentSessionId }),
          ...(target.parentRunId === undefined ? {} : { parentRunId: target.parentRunId }),
          ...(target.hiveRootSessionId === undefined
            ? {}
            : { hiveRootSessionId: target.hiveRootSessionId }),
          ...(target.depth === undefined ? {} : { depth: target.depth }),
        })
        yield* recordAgentMadeSession(sql, {
          operation: outcome.operation,
          sessionId: input.session.sessionId,
          callerId: input.callerId,
          idempotencyKey: input.request.idempotencyKey,
          now: input.now,
        })
        yield* storeLifecycleOutcome(sql, input, scope, requestJson, outcome)
        return lifecycleResponse(input, false, outcome)
      }),
    )
    .pipe(
      Effect.mapError((cause) =>
        cause instanceof SessionLifecycleRepositoryError
          ? cause
          : repositoryError('execute-lifecycle', cause),
      ),
    )
}

function findReplay(
  sql: SqlClient.SqlClient,
  input: Parameters<NonNullable<SessionLifecycleRepositoryShape['findReplay']>>[0],
) {
  const scope = targetScopeForRequest(input.request)
  const requestJson = canonicalJson(input.request.command)
  // A reserved key is refused before anything is prepared for the create.
  return Effect.flatMap(reservedIdempotencyKeyRejection(sql, input), (reserved) =>
    reserved ? Effect.succeed(reserved) : findLifecycleReplay(sql, input, scope, requestJson),
  ).pipe(
    Effect.mapError((cause) =>
      cause instanceof SessionLifecycleRepositoryError
        ? cause
        : repositoryError('find-lifecycle-replay', cause),
    ),
  )
}

export const SqliteSessionLifecycleRepositoryLive = Layer.effect(
  SessionLifecycleRepository,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    return SessionLifecycleRepository.of({
      findReplay: (input) => findReplay(sql, input),
      execute: (input) => execute(sql, input),
    })
  }),
)
