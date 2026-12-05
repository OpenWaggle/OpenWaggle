import * as SqlClient from 'effect/sql/SqlClient'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { SessionControlRepositoryError } from '../errors'
import {
  type ChatProjectMoveOutcome,
  type ChatProjectMoveRefusalCode,
  ChatProjectMoveRepository,
  type ChatProjectMoveRepositoryShape,
} from '../ports/chat-project-move-repository'
import { resolveHandoffWorkspace } from './sqlite-session-organization-workspace'

interface MovingSessionRow {
  readonly project_path: string | null
  readonly workspace_id: string | null
  readonly workspace_kind: string | null
  readonly active_run_id: string | null
  readonly owns_bound_folder: number
}

function repositoryError(operation: string, cause: unknown) {
  return new SessionControlRepositoryError({ operation, cause })
}

function loadMovingSession(sql: SqlClient.SqlClient, sessionId: string) {
  return sql<MovingSessionRow>`
    SELECT sessions.project_path, binding.workspace_id, workspace.kind AS workspace_kind,
      session_control_states.active_run_id,
      EXISTS (
        SELECT 1 FROM session_chat_folders
        WHERE session_id = sessions.id AND workspace_id = binding.workspace_id
      ) AS owns_bound_folder
    FROM sessions
    LEFT JOIN session_workspace_bindings AS binding ON binding.session_id = sessions.id
    LEFT JOIN workspace_resources AS workspace ON workspace.id = binding.workspace_id
    LEFT JOIN session_control_states ON session_control_states.session_id = sessions.id
    WHERE sessions.id = ${sessionId}
    LIMIT 1
  `
}

/**
 * Why `session` may not move, or null: it must be an idle Chat that owns the Chat folder it works
 * in. A Worker of a Chat works there too but owns nothing, and stays when its Chat moves.
 */
function refusalOf(session: MovingSessionRow | undefined) {
  if (!session) return refusal('session_not_found')
  if (session.project_path !== null || session.workspace_kind !== 'chat-folder') {
    return refusal('session_not_a_chat')
  }
  if (session.owns_bound_folder !== 1) return refusal('chat_worker_not_movable')
  return session.active_run_id ? refusal('session_not_idle') : null
}

function refusal(code: ChatProjectMoveRefusalCode) {
  const outcome: ChatProjectMoveOutcome = { status: 'refused', code }
  return outcome
}

function moveChat(
  sql: SqlClient.SqlClient,
  input: Parameters<ChatProjectMoveRepositoryShape['move']>[0],
) {
  return Effect.gen(function* () {
    const refusal = refusalOf((yield* loadMovingSession(sql, input.sessionId))[0])
    if (refusal) return refusal
    // The project's opened checkout, as a handoff to `local` finds or records it.
    const workspace = yield* resolveHandoffWorkspace(sql, {
      sessionId: input.sessionId,
      projectPath: input.projectPath,
      workspace: { mode: 'local' },
      now: input.now,
    })
    if (!workspace) return yield* Effect.fail(new Error(`No checkout for ${input.projectPath}.`))
    yield* sql`
      UPDATE session_workspace_bindings SET workspace_id = ${workspace.id}, bound_at = ${input.now}
      WHERE session_id = ${input.sessionId}
    `
    yield* sql`
      UPDATE sessions
      SET project_path = ${input.projectPath}, environment_mode = ${'local'}, worktree_path = NULL,
          worktree_base_ref = NULL, worktree_start_from_origin = 0, updated_at = ${input.now}
      WHERE id = ${input.sessionId}
    `
    yield* sql`
      INSERT INTO session_project_moves (
        session_id, project_path, moved_at, after_node_created_order
      ) VALUES (
        ${input.sessionId}, ${input.projectPath}, ${input.now},
        (SELECT MAX(created_order) FROM session_nodes WHERE session_id = ${input.sessionId})
      )
    `
    // The Session's Heartbeats go with it: they target the Session, wherever it works.
    yield* sql`
      UPDATE scheduled_tasks SET project_path = ${input.projectPath}, updated_at = ${input.now}
      WHERE target_session_id = ${input.sessionId} AND kind = ${'heartbeat'}
    `
    return { status: 'moved' } satisfies ChatProjectMoveOutcome
  })
}

export const SqliteChatProjectMoveRepositoryLive = Layer.effect(
  ChatProjectMoveRepository,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    return ChatProjectMoveRepository.of({
      projectHasSessions: (projectPath) =>
        sql<{ readonly known: number }>`
          SELECT EXISTS (SELECT 1 FROM sessions WHERE project_path = ${projectPath})
            OR EXISTS (SELECT 1 FROM workspace_resources WHERE project_path = ${projectPath})
            AS known
        `.pipe(
          Effect.map((rows) => rows[0]?.known === 1),
          Effect.mapError((cause) => repositoryError('chat-move-project-known', cause)),
        ),
      move: (input) =>
        sql
          .withTransaction(moveChat(sql, input))
          .pipe(Effect.mapError((cause) => repositoryError('move-chat-to-project', cause))),
    })
  }),
)
