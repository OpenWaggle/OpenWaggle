import path from 'node:path'
import * as SqlClient from 'effect/sql/SqlClient'
import { SESSION_CONTROL_CONTRACT_VERSION } from '@shared/types/session-control'
import * as Effect from 'effect/Effect'
import { organizeSession } from '../../application/session-organization-service'
import { GitSessionWorkspaceHandoffServiceLive } from '../git-session-workspace-handoff-service'
import { makeSessionControlTestLayer } from './sqlite-session-control-test-layer'

/*
 * A Session handed off into an existing Workspace through the Host's own path: real SQLite, the
 * real handoff service and so real Git. The Session ran in the repository's own checkout, and the
 * target is the person's other checkout of it.
 */

const SESSION = 'session-moving'
export const SOURCE_WORKSPACE = 'workspace-source'
const TARGET_WORKSPACE = 'workspace-existing'

interface Checkouts {
  readonly temporaryRoot: string
  readonly repository: string
  /** The other checkout, a worktree of the branch `existing`. */
  readonly target: string
}

function insertSessionAndWorkspaces(sql: SqlClient.SqlClient, { repository, target }: Checkouts) {
  return Effect.gen(function* () {
    yield* sql`INSERT INTO sessions (id, project_path) VALUES (${SESSION}, ${repository})`
    yield* sql`
      INSERT INTO workspace_resources (
        id, project_path, kind, working_path, lifecycle_state,
        worktree_branch, worktree_start_from_origin, created_at, updated_at
      ) VALUES
        (${SOURCE_WORKSPACE}, ${repository}, ${'local'}, ${repository}, ${'ready'},
         ${null}, ${0}, ${1000}, ${1000}),
        (${TARGET_WORKSPACE}, ${repository}, ${'managed-worktree'}, ${target}, ${'ready'},
         ${'existing'}, ${0}, ${1000}, ${1000})
    `
    yield* sql`
      INSERT INTO session_workspace_bindings (session_id, workspace_id, bound_at)
      VALUES (${SESSION}, ${SOURCE_WORKSPACE}, ${1000})
    `
    yield* sql`
      INSERT INTO session_runs (id, session_id, status, created_at, updated_at)
      VALUES (${'run-moving'}, ${SESSION}, ${'completed'}, ${1000}, ${1000})
    `
    yield* sql`
      INSERT INTO session_control_states (
        session_id, state_revision, active_run_id, queue_state, queue_revision, updated_at
      ) VALUES (${SESSION}, ${0}, ${null}, ${'running'}, ${0}, ${1000})
    `
    // Only a node's existence is read, by the handoff's "does this Session have history" query.
    yield* sql.unsafe(`CREATE TABLE IF NOT EXISTS session_nodes (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE
    )`)
  })
}

/**
 * Hands the Session off into the other checkout, and answers the outcome with what the Host then
 * records: the target Workspace's state, and the Workspace the Session is bound to.
 */
export function handOffIntoExistingWorkspace(checkouts: Checkouts) {
  const layer = makeSessionControlTestLayer(
    path.join(checkouts.temporaryRoot, 'moving.sqlite'),
    undefined,
    GitSessionWorkspaceHandoffServiceLive,
  )
  const request = {
    contractVersion: SESSION_CONTROL_CONTRACT_VERSION,
    requestId: 'moving-request',
    idempotencyKey: 'moving-key',
    command: {
      operation: 'handoff',
      sessionId: SESSION,
      workspace: { mode: 'existing', workspaceId: TARGET_WORKSPACE },
    },
  } as const
  return Effect.runPromise(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      yield* insertSessionAndWorkspaces(sql, checkouts)
      const { outcome } = yield* organizeSession({ callerId: 'local-user', request })
      const workspaces = yield* sql<{
        readonly lifecycle_state: string
        readonly handoff_seed_state: string
        readonly handoff_seed_ref: string | null
      }>`
        SELECT lifecycle_state, handoff_seed_state, handoff_seed_ref
        FROM workspace_resources WHERE id = ${TARGET_WORKSPACE}
      `
      const bound = yield* sql<{ readonly workspace_id: string }>`
        SELECT workspace_id FROM session_workspace_bindings WHERE session_id = ${SESSION}
      `
      return { outcome, targetWorkspace: workspaces[0], boundTo: bound[0]?.workspace_id }
    }).pipe(Effect.provide(layer)),
  )
}
