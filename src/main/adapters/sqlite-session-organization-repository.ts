import * as SqlClient from 'effect/sql/SqlClient'
import { canonicalJson } from '@shared/canonical-json'
import { sessionHostRefusal } from '@shared/domain/session-host-refusals'
import type { SessionControlMutationOutcome } from '@shared/types/session-control'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { SessionControlRepositoryError } from '../errors'
import {
  SessionOrganizationRepository,
  type SessionOrganizationRepositoryShape,
} from '../ports/session-organization-repository'
import { organizationOutcome, persistOrganizationMutation } from './session-organization-outcome'
import { prepareSessionArchive } from './sqlite-session-archive-preflight'
import {
  assertBoundSessionAuthoritySnapshot,
  refreshHandoffAuthority,
} from './sqlite-session-authority-snapshot-refresh'
import { decodeStoredSessionControlMutationOutcome } from './sqlite-session-control-outcome-decoder'
import { admitExistingHandoff } from './sqlite-session-existing-workspace-handoff-admission'
import {
  abortExistingHandoff,
  completeExistingHandoff,
} from './sqlite-session-existing-workspace-handoff-finalization'
import { completeHandoffCleanup } from './sqlite-session-handoff-cleanup'
import {
  type OrganizationWorkspaceRow,
  resolveHandoffWorkspace,
} from './sqlite-session-organization-workspace'
import { readSessionSelfArchiveState } from './sqlite-session-self-archive-state'

interface OperationRow {
  readonly request_json: string
  readonly status: 'pending' | 'completed'
  readonly outcome_json: string | null
}

interface OrganizationSessionRow {
  readonly project_path: string | null
  readonly workspace_id: string | null
  readonly workspace_state: OrganizationWorkspaceRow['lifecycle_state'] | null
  readonly active_run_id: string | null
}

function repositoryError(operation: string, cause: unknown) {
  return new SessionControlRepositoryError({ operation, cause })
}

function loadOrganizationSession(sql: SqlClient.SqlClient, sessionId: string) {
  return sql<OrganizationSessionRow>`
    SELECT
      sessions.project_path,
      session_workspace_bindings.workspace_id,
      workspace_resources.lifecycle_state AS workspace_state,
      session_control_states.active_run_id
    FROM sessions
    LEFT JOIN session_workspace_bindings
      ON session_workspace_bindings.session_id = sessions.id
    LEFT JOIN workspace_resources
      ON workspace_resources.id = session_workspace_bindings.workspace_id
    LEFT JOIN session_control_states
      ON session_control_states.session_id = sessions.id
    WHERE sessions.id = ${sessionId}
    LIMIT 1
  `
}

function canHandoffSession(session: OrganizationSessionRow) {
  return Boolean(
    session.workspace_id &&
    session.project_path &&
    !session.active_run_id &&
    (session.workspace_state === 'ready' || session.workspace_state === 'pending'),
  )
}

function applyHandoff(
  sql: SqlClient.SqlClient,
  command: Extract<
    Parameters<SessionOrganizationRepositoryShape['execute']>[0]['request']['command'],
    { operation: 'handoff' }
  >,
  session: OrganizationSessionRow,
  preparedHandoff: Parameters<SessionOrganizationRepositoryShape['execute']>[0]['preparedHandoff'],
  defaultStartFromOrigin: boolean | undefined,
  configuredWorktreesRoot: string | null | undefined,
  now: number,
) {
  return Effect.gen(function* () {
    if (!canHandoffSession(session) || !session.project_path || !session.workspace_id) {
      return null
    }
    yield* assertBoundSessionAuthoritySnapshot(sql, command.sessionId)
    const workspace = yield* resolveHandoffWorkspace(sql, {
      sessionId: command.sessionId,
      projectPath: session.project_path,
      workspace: command.workspace,
      now,
      ...(preparedHandoff ? { preparedHandoff } : {}),
      ...(defaultStartFromOrigin !== undefined ? { defaultStartFromOrigin } : {}),
      ...(configuredWorktreesRoot !== undefined ? { configuredWorktreesRoot } : {}),
    })
    if (
      !workspace ||
      workspace.project_path !== session.project_path ||
      (workspace.lifecycle_state !== 'ready' && workspace.lifecycle_state !== 'pending')
    ) {
      return null
    }
    yield* refreshHandoffAuthority(sql, command.sessionId, workspace, now)
    yield* sql`
      UPDATE session_workspace_bindings
      SET workspace_id = ${workspace.id}, bound_at = ${now}
      WHERE session_id = ${command.sessionId}
    `
    yield* sql`
      UPDATE sessions
      SET environment_mode = ${workspace.kind === 'managed-worktree' ? 'worktree' : 'local'},
          worktree_path = ${
            workspace.kind === 'managed-worktree' && workspace.lifecycle_state === 'ready'
              ? workspace.working_path
              : null
          },
          worktree_base_ref = ${workspace.worktree_base_ref},
          worktree_start_from_origin = ${workspace.worktree_start_from_origin},
          updated_at = ${now}
      WHERE id = ${command.sessionId}
    `
    yield* sql`
      DELETE FROM workspace_resources
      WHERE id = ${session.workspace_id}
        AND lifecycle_state = ${'pending'}
        AND NOT EXISTS (
          SELECT 1 FROM session_workspace_bindings
          WHERE workspace_id = ${session.workspace_id}
        )
    `
    return {
      operation: 'handoff',
      effect: 'session-handed-off',
      sessionId: command.sessionId,
      previousWorkspaceId: session.workspace_id,
      workspaceId: workspace.id,
      workspaceState: workspace.lifecycle_state,
    } satisfies SessionControlMutationOutcome
  })
}

/**
 * A handoff the repository refuses: for the preparation's reason, with the sentence it wrote,
 * or because the Session is busy or its Workspace is not ready.
 */
function handoffRejection(
  input: Parameters<SessionOrganizationRepositoryShape['execute']>[0],
  sessionId: string,
  session: { readonly active_run_id: string | null },
) {
  const code =
    input.preparationRejectionCode ??
    (session.active_run_id ? 'session_not_idle' : 'workspace_unavailable')
  const message = input.preparationRejectionCode ? input.preparationRejectionMessage : undefined
  return {
    operation: 'handoff',
    effect: 'rejected',
    sessionId,
    ...sessionHostRefusal(code),
    ...(message ? { message } : {}),
  } satisfies SessionControlMutationOutcome
}

/** One journaled organization mutation; nests as a savepoint inside a caller's transaction. */
export function executeOrganization(
  sql: SqlClient.SqlClient,
  input: Parameters<SessionOrganizationRepositoryShape['execute']>[0],
) {
  const command = input.request.command
  const requestJson = canonicalJson(command)
  return sql
    .withTransaction(
      Effect.gen(function* () {
        const existingRows = yield* sql<OperationRow>`
        SELECT request_json, status, outcome_json FROM session_operations
        WHERE caller_id = ${input.callerId} AND operation = ${command.operation}
          AND target_scope = ${command.sessionId}
          AND idempotency_key = ${input.request.idempotencyKey}
        LIMIT 1
      `
        const existing = existingRows[0]
        if (existing) {
          if (existing.request_json !== requestJson || !existing.outcome_json) {
            return yield* Effect.fail(
              repositoryError('organization-idempotency-key-reused', command),
            )
          }
          const outcome = decodeStoredSessionControlMutationOutcome(existing.outcome_json)
          return { outcome, replayed: true }
        }
        const sessions = yield* loadOrganizationSession(sql, command.sessionId)
        const session = sessions[0]
        const now = Date.now()
        const handoffOutcome =
          command.operation === 'handoff' && session && !input.preparationRejectionCode
            ? yield* applyHandoff(
                sql,
                command,
                session,
                input.preparedHandoff,
                input.defaultStartFromOrigin,
                input.configuredWorktreesRoot,
                now,
              )
            : undefined
        const outcome = session
          ? command.operation === 'handoff'
            ? (handoffOutcome ?? handoffRejection(input, command.sessionId, session))
            : organizationOutcome(command)
          : ({
              operation: command.operation,
              effect: 'rejected',
              sessionId: command.sessionId,
              ...sessionHostRefusal('session_not_found'),
            } satisfies SessionControlMutationOutcome)
        if (outcome.effect !== 'rejected') {
          if (command.operation !== 'handoff') yield* persistOrganizationMutation(sql, command, now)
        }
        yield* sql`INSERT INTO session_operations (
        caller_id, operation, target_scope, idempotency_key, request_json,
        status, outcome_json, created_at, updated_at
      ) VALUES (
        ${input.callerId}, ${command.operation}, ${command.sessionId},
        ${input.request.idempotencyKey}, ${requestJson}, ${'completed'},
        ${JSON.stringify(outcome)}, ${now}, ${now}
      )`
        return { outcome, replayed: false }
      }),
    )
    .pipe(
      Effect.map(({ outcome, replayed }) => ({
        contractVersion: input.request.contractVersion,
        requestId: input.request.requestId,
        idempotencyKey: input.request.idempotencyKey,
        replayed,
        outcome,
      })),
      Effect.mapError((cause) =>
        cause instanceof SessionControlRepositoryError
          ? cause
          : repositoryError('execute-session-organization', cause),
      ),
    )
}

export const SqliteSessionOrganizationRepositoryLive = Layer.effect(
  SessionOrganizationRepository,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    return SessionOrganizationRepository.of({
      prepareArchive: (input) =>
        prepareSessionArchive(sql, input, () => executeOrganization(sql, input)),
      readSelfArchiveState: (input) => readSessionSelfArchiveState(sql, input),
      execute: (input) => executeOrganization(sql, input),
      admitExistingHandoff: (input) => admitExistingHandoff(sql, input),
      completeExistingHandoff: (input) => completeExistingHandoff(sql, input),
      abortExistingHandoff: (input) => abortExistingHandoff(sql, input),
      completeHandoffCleanup: (input) => completeHandoffCleanup(sql, input),
    })
  }),
)
