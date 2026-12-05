import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type * as SqlClient from 'effect/sql/SqlClient'
import * as Effect from 'effect/Effect'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { CHAT_FOLDER_WORKSPACE_MIGRATION } from '../chat-folder-workspace-migration'
import { runMigrations } from '../database-migration-runner'
import { APP_MIGRATIONS } from '../database-migrations'
import { PROJECT_ACTION_MIGRATIONS } from '../project-action-migration'
import { SESSION_AUTHORITY_REVISION_SCHEMA_STATEMENTS } from '../session-authority-revision-schema'
import { SESSION_HOST_SUPPORTED_MAX_MIGRATION_ID } from '../session-host-schema-identity'
import { withMigrationDatabase } from './database-migrations.test-harness'

/**
 * The Workspace tables as release 1.x left them, before a Chat folder could be a Workspace
 * resource: two kinds, and every resource in a project.
 */
const RELEASED_WORKSPACE_SCHEMA = [
  `CREATE TABLE sessions (id TEXT PRIMARY KEY)`,
  `CREATE TABLE workspace_resources (
    id TEXT PRIMARY KEY,
    project_path TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('local', 'managed-worktree')),
    working_path TEXT NOT NULL,
    lifecycle_state TEXT NOT NULL CHECK (
      lifecycle_state IN ('pending', 'materializing', 'ready', 'missing', 'releasing', 'failed')
    ),
    worktree_branch TEXT,
    worktree_base_ref TEXT,
    handoff_seed_ref TEXT,
    handoff_seed_base_ref TEXT,
    handoff_seed_state TEXT NOT NULL DEFAULT 'none' CHECK (
      handoff_seed_state IN ('none', 'pending', 'applied', 'failed')
    ),
    worktree_start_from_origin INTEGER NOT NULL DEFAULT 0 CHECK (
      worktree_start_from_origin IN (0, 1)
    ),
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE (project_path, working_path)
  )`,
  `CREATE INDEX idx_workspace_resources_project_kind
   ON workspace_resources (project_path, kind, lifecycle_state, id)`,
  `CREATE INDEX idx_workspace_resources_working_path ON workspace_resources (working_path, id)`,
  `CREATE TABLE session_workspace_bindings (
    session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
    workspace_id TEXT NOT NULL REFERENCES workspace_resources(id),
    bound_at INTEGER NOT NULL
  )`,
  ...PROJECT_ACTION_MIGRATIONS.flatMap((migration) => migration.statements),
  ...SESSION_AUTHORITY_REVISION_SCHEMA_STATEMENTS.filter(
    (statement) =>
      !statement.includes('ON session_') &&
      !statement.includes('ON derived_') &&
      !statement.includes('ON session_client_profiles'),
  ),
]

let tmpRoot = ''

beforeEach(async () => {
  tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'ow-chat-folder-migration-'))
})

afterEach(async () => {
  await fs.rm(tmpRoot, { recursive: true, force: true })
})

function releasedDatabase(sql: SqlClient.SqlClient) {
  return Effect.gen(function* () {
    // As the app opens it: a rebuild must not cascade into the tables that reference it.
    yield* sql.unsafe('PRAGMA foreign_keys = ON')
    for (const statement of RELEASED_WORKSPACE_SCHEMA) yield* sql.unsafe(statement)
    yield* sql`INSERT INTO sessions (id) VALUES (${'session-local'}), (${'session-worktree'})`
    yield* sql`
      INSERT INTO workspace_resources (
        id, project_path, kind, working_path, lifecycle_state, worktree_branch,
        worktree_start_from_origin, created_at, updated_at
      ) VALUES
        (${'workspace-local'}, ${'/project'}, ${'local'}, ${'/project'}, ${'ready'}, ${null},
         ${0}, ${1}, ${2}),
        (${'workspace-worktree'}, ${'/project'}, ${'managed-worktree'}, ${'/worktrees/one'},
         ${'ready'}, ${'ow/one'}, ${1}, ${3}, ${4})
    `
    yield* sql`
      INSERT INTO session_workspace_bindings (session_id, workspace_id, bound_at) VALUES
        (${'session-local'}, ${'workspace-local'}, ${5}),
        (${'session-worktree'}, ${'workspace-worktree'}, ${6})
    `
    yield* sql`
      INSERT INTO workspace_preparation (workspace_id, revision, state_json)
      VALUES (${'workspace-worktree'}, ${1}, ${'{}'})
    `
    yield* sql`
      INSERT INTO project_action_runs (id, workspace_id, action_id, status, started_at, record_json)
      VALUES (${'run-1'}, ${'workspace-local'}, ${'dev'}, ${'running'}, ${7}, ${'{}'})
    `
  })
}

/** Every message down an error's `cause` chain; the SQL client wraps SQLite's own error. */
function causeMessages(error: unknown): string {
  if (!(error instanceof Error)) return String(error)
  return `${error.message} ${error.cause === undefined ? '' : causeMessages(error.cause)}`
}

function insertWorkspace(
  sql: SqlClient.SqlClient,
  id: string,
  projectPath: string | null,
  kind: string,
) {
  return sql`
    INSERT INTO workspace_resources (
      id, project_path, kind, working_path, lifecycle_state, created_at, updated_at
    ) VALUES (${id}, ${projectPath}, ${kind}, ${`/chats/${id}`}, ${'ready'}, ${8}, ${8})
  `
}

describe('Chat folder Workspace migration', () => {
  it('is migration 91, which this binary supports', () => {
    expect(CHAT_FOLDER_WORKSPACE_MIGRATION.id).toBe(91)
    expect(APP_MIGRATIONS).toContain(CHAT_FOLDER_WORKSPACE_MIGRATION)
    expect(SESSION_HOST_SUPPORTED_MAX_MIGRATION_ID).toBeGreaterThanOrEqual(
      CHAT_FOLDER_WORKSPACE_MIGRATION.id,
    )
  })

  it('keeps every Workspace resource and what refers to it', async () => {
    const result = await withMigrationDatabase(tmpRoot, (sql) =>
      Effect.gen(function* () {
        yield* releasedDatabase(sql)
        yield* runMigrations([CHAT_FOLDER_WORKSPACE_MIGRATION])
        return {
          workspaces: yield* sql`
            SELECT id, project_path, kind, working_path, worktree_branch,
              worktree_start_from_origin, created_at, updated_at
            FROM workspace_resources ORDER BY id
          `,
          bindings: yield* sql`SELECT session_id, workspace_id FROM session_workspace_bindings
            ORDER BY session_id`,
          preparations: yield* sql`SELECT workspace_id FROM workspace_preparation`,
          actionRuns: yield* sql`SELECT id, workspace_id FROM project_action_runs`,
          foreignKeys: yield* sql`PRAGMA foreign_keys`,
        }
      }),
    )

    expect(result.workspaces).toEqual([
      {
        id: 'workspace-local',
        project_path: '/project',
        kind: 'local',
        working_path: '/project',
        worktree_branch: null,
        worktree_start_from_origin: 0,
        created_at: 1,
        updated_at: 2,
      },
      {
        id: 'workspace-worktree',
        project_path: '/project',
        kind: 'managed-worktree',
        working_path: '/worktrees/one',
        worktree_branch: 'ow/one',
        worktree_start_from_origin: 1,
        created_at: 3,
        updated_at: 4,
      },
    ])
    expect(result.bindings).toEqual([
      { session_id: 'session-local', workspace_id: 'workspace-local' },
      { session_id: 'session-worktree', workspace_id: 'workspace-worktree' },
    ])
    expect(result.preparations).toEqual([{ workspace_id: 'workspace-worktree' }])
    expect(result.actionRuns).toEqual([{ id: 'run-1', workspace_id: 'workspace-local' }])
    expect(result.foreignKeys).toEqual([{ foreign_keys: 1 }])
  })

  it('records a Chat folder with no project, and the Session that owns it', async () => {
    const owners = await withMigrationDatabase(tmpRoot, (sql) =>
      Effect.gen(function* () {
        yield* releasedDatabase(sql)
        yield* runMigrations([CHAT_FOLDER_WORKSPACE_MIGRATION])
        yield* insertWorkspace(sql, 'workspace-chat', null, 'chat-folder')
        yield* sql`INSERT INTO sessions (id) VALUES (${'session-chat'})`
        yield* sql`
          INSERT INTO session_chat_folders (session_id, workspace_id, created_at)
          VALUES (${'session-chat'}, ${'workspace-chat'}, ${9})
        `
        return yield* sql`SELECT session_id, workspace_id FROM session_chat_folders`
      }),
    )

    expect(owners).toEqual([{ session_id: 'session-chat', workspace_id: 'workspace-chat' }])
  })

  it.each([
    ['a Chat folder in a project', '/project', 'chat-folder'],
    ['a checkout in no project', null, 'local'],
    ['a worktree in no project', null, 'managed-worktree'],
  ])('refuses %s', async (_case, projectPath, kind) => {
    const failure = await withMigrationDatabase(tmpRoot, (sql) =>
      Effect.gen(function* () {
        yield* releasedDatabase(sql)
        yield* runMigrations([CHAT_FOLDER_WORKSPACE_MIGRATION])
        return yield* Effect.flip(insertWorkspace(sql, 'workspace-new', projectPath, kind))
      }),
    )

    expect(causeMessages(failure)).toMatch(/CHECK constraint failed/)
  })

  it('still queues a removed Workspace’s action history and counts authority changes', async () => {
    const result = await withMigrationDatabase(tmpRoot, (sql) =>
      Effect.gen(function* () {
        yield* releasedDatabase(sql)
        yield* runMigrations([CHAT_FOLDER_WORKSPACE_MIGRATION])
        const [before] = yield* sql<{ revision: number }>`
          SELECT revision FROM session_authority_revision
        `
        yield* sql`DELETE FROM project_action_runs`
        yield* sql`
          INSERT INTO project_action_runs (id, workspace_id, action_id, status, started_at, record_json)
          VALUES (${'run-2'}, ${'workspace-worktree'}, ${'dev'}, ${'done'}, ${7}, ${'{}'})
        `
        yield* sql`DELETE FROM session_workspace_bindings WHERE workspace_id = ${'workspace-worktree'}`
        yield* sql`DELETE FROM workspace_resources WHERE id = ${'workspace-worktree'}`
        const [after] = yield* sql<{ revision: number }>`
          SELECT revision FROM session_authority_revision
        `
        return {
          revisionGrew: (after?.revision ?? 0) > (before?.revision ?? 0),
          cleanup: yield* sql`SELECT workspace_id FROM project_action_history_cleanup`,
        }
      }),
    )

    expect(result.revisionGrew).toBe(true)
    expect(result.cleanup).toEqual([{ workspace_id: 'workspace-worktree' }])
  })
})
