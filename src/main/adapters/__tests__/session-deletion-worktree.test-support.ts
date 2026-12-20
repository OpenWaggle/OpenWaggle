import path from 'node:path'
import * as SqlClient from 'effect/sql/SqlClient'
import type { SessionId } from '@shared/types/brand'
import * as Effect from 'effect/Effect'
import { NoopActionRunServiceLayer } from '../../application/__tests__/action-run-service-test-layer'
import { NoopWorkspacePreparationLayer } from '../../application/__tests__/workspace-preparation-test-layer'
import {
  SessionProjectionRepository,
  type SessionProjectionRepositoryShape,
} from '../../ports/session-projection-repository'
import { SessionTranscriptFiles } from '../../ports/session-transcript-files'
import { createSession } from '../../store/session-details'
import type { SessionDeletionPhase } from '../../store/session-details/session-deletion-journal'
import { runStoreEffect } from '../../store/store-runtime'
import { resolveLifecycleWorkspace } from '../sqlite-session-lifecycle-support'
import { SqliteSessionProjectionRepositoryLive } from '../sqlite-session-projection-repository'
import { SqliteSessionWorkspaceResourceRepositoryLive } from '../sqlite-session-workspace-resource-repository'

export type WorktreeLifecycle = 'pending' | 'ready' | 'materializing' | 'releasing'

/**
 * A Session bound to a managed worktree's Workspace in `lifecycle`, as the Host records one. The
 * worktree's folder is planned under `root` and not made.
 */
export async function sessionInWorktree(input: {
  readonly project: string
  readonly root: string
  readonly name: string
  readonly lifecycle: WorktreeLifecycle
}) {
  const session = await createSession({ projectPath: input.project, piSessionId: input.name })
  const workspaceId = `workspace-${input.name}`
  const workingPath = path.join(input.root, 'worktrees', workspaceId)
  await runStoreEffect(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      yield* sql.withTransaction(
        Effect.gen(function* () {
          yield* resolveLifecycleWorkspace(
            sql,
            {
              mode: 'provisioned',
              workspace: {
                id: workspaceId,
                projectPath: input.project,
                kind: 'managed-worktree',
                workingPath,
                lifecycleState: 'pending',
                worktreeBranch: `ow/${input.name}`,
              },
            },
            undefined,
            Date.now(),
          )
          yield* sql`UPDATE workspace_resources SET lifecycle_state = ${input.lifecycle}
            WHERE id = ${workspaceId}`
          yield* sql`INSERT INTO session_workspace_bindings (session_id, workspace_id, bound_at)
            VALUES (${session.id}, ${workspaceId}, ${Date.now()})`
          yield* sql`UPDATE sessions SET environment_mode = ${'worktree'} WHERE id = ${session.id}`
        }),
      )
    }),
  )
  return { sessionId: session.id, workspaceId, workingPath }
}

/** The Host's own repository: its store, its worktree prune and its removal admission. */
function withRepository<A, E>(
  use: (repository: SessionProjectionRepositoryShape) => Effect.Effect<A, E>,
) {
  return runStoreEffect(
    Effect.gen(function* () {
      return yield* use(yield* SessionProjectionRepository)
    }).pipe(
      Effect.provide(SqliteSessionProjectionRepositoryLive),
      Effect.provide(NoopActionRunServiceLayer),
      Effect.provide(NoopWorkspacePreparationLayer),
      Effect.provide(SqliteSessionWorkspaceResourceRepositoryLive),
      Effect.provideService(
        SessionTranscriptFiles,
        SessionTranscriptFiles.of({ listTranscriptFiles: () => Effect.succeed([]) }),
      ),
    ),
  )
}

export function deleteSession(id: SessionId) {
  return withRepository((repository) => repository.delete(id))
}

/** What a starting Host does with the Session deletions it stopped in. */
export function recoverPendingDeletions() {
  return withRepository((repository) => repository.recoverPendingDeletions?.() ?? Effect.void)
}

/** How many rows are left of a Session, its binding, a Workspace and the Session's deletion. */
export async function deletionRows(sessionId: string, workspaceId: string) {
  return runStoreEffect(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const rows = yield* sql`
        SELECT
          (SELECT COUNT(*) FROM sessions WHERE id = ${sessionId}) AS session,
          (SELECT COUNT(*) FROM session_workspace_bindings
           WHERE session_id = ${sessionId}) AS binding,
          (SELECT COUNT(*) FROM workspace_resources WHERE id = ${workspaceId}) AS workspace,
          (SELECT COUNT(*) FROM session_deletion_operations
           WHERE session_id = ${sessionId}) AS journal
      `
      return rows[0]
    }),
  )
}

export const ALL_GONE = { session: 0, binding: 0, workspace: 0, journal: 0 }

/** A journal a Host stopped in at `phase`, after its durable delete removed the Session's row. */
export async function journalLeftAt(input: {
  readonly sessionId: SessionId
  readonly phase: SessionDeletionPhase
  readonly projectPath: string
  readonly worktreePath: string | null
}) {
  await runStoreEffect(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const now = Date.now()
      yield* sql`
        INSERT INTO session_deletion_operations (
          session_id, phase, project_path, worktree_project_path, worktree_path,
          created_at, updated_at
        ) VALUES (
          ${input.sessionId}, ${input.phase}, ${input.projectPath},
          ${input.worktreePath === null ? null : input.projectPath}, ${input.worktreePath},
          ${now}, ${now}
        )
      `
      yield* sql`DELETE FROM session_workspace_bindings WHERE session_id = ${input.sessionId}`
      yield* sql`DELETE FROM sessions WHERE id = ${input.sessionId}`
    }),
  )
}
