import * as Effect from 'effect/Effect'
import * as SqlClient from 'effect/sql/SqlClient'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as SqliteClient from '../../services/sqlite-client'

const listWorktreesMock = vi.fn()

vi.mock('../../services/git/git-host-operations', () => ({
  listWorktrees: (projectPath: string) => listWorktreesMock(projectPath),
}))

import { listWorktreesWithWorkspaceMetadata } from '../host-ui-worktree-list'

const LAST_USED_TIMESTAMP = 1_700_000_123
const OLDER_TIMESTAMP = 1_700_000_000

describe('listWorktreesWithWorkspaceMetadata', () => {
  beforeEach(() => {
    listWorktreesMock.mockReset()
  })

  it('returns plain git worktrees when SqlClient is unavailable', async () => {
    listWorktreesMock.mockReturnValue(
      Effect.succeed({
        worktrees: [
          { path: '/repo', branch: 'main', head: 'aaa', isMain: true },
          { path: '/wt/a', branch: 'ow/fix-bug', head: 'bbb', isMain: false },
        ],
      }),
    )

    const result = await Effect.runPromise(listWorktreesWithWorkspaceMetadata('/repo'))
    expect(result.worktrees).toHaveLength(2)
    expect(result.worktrees[1]?.workspaceId).toBeUndefined()
  })

  it('attaches workspaceId and lastUsedAt to matching ready managed worktrees only', async () => {
    listWorktreesMock.mockReturnValue(
      Effect.succeed({
        worktrees: [
          { path: '/repo', branch: 'main', head: 'aaa', isMain: true },
          { path: '/wt/managed/', branch: 'ow/fix-bug', head: 'bbb', isMain: false },
          { path: '/wt/pending', branch: 'ow/pending', head: 'ddd', isMain: false },
          { path: '/wt/external', branch: 'feat/other', head: 'ccc', isMain: false },
        ],
      }),
    )

    const program = Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      yield* sql.unsafe(`
        CREATE TABLE workspace_resources (
          id TEXT PRIMARY KEY,
          kind TEXT NOT NULL,
          working_path TEXT NOT NULL,
          lifecycle_state TEXT NOT NULL,
          updated_at INTEGER NOT NULL
        )
      `)
      yield* sql.unsafe(`
        CREATE TABLE session_workspace_bindings (
          session_id TEXT NOT NULL,
          workspace_id TEXT NOT NULL
        )
      `)
      yield* sql.unsafe(`
        CREATE TABLE sessions (
          id TEXT PRIMARY KEY,
          updated_at INTEGER NOT NULL
        )
      `)
      yield* sql`
        INSERT INTO workspace_resources (id, kind, working_path, lifecycle_state, updated_at)
        VALUES
          (${'ws-ready-1'}, ${'managed-worktree'}, ${'/wt/managed'}, ${'ready'}, ${OLDER_TIMESTAMP}),
          (${'ws-pending'}, ${'managed-worktree'}, ${'/wt/pending'}, ${'pending'}, ${LAST_USED_TIMESTAMP}),
          (${'ws-main-ignored'}, ${'managed-worktree'}, ${'/repo'}, ${'ready'}, ${LAST_USED_TIMESTAMP})
      `
      yield* sql`
        INSERT INTO sessions (id, updated_at) VALUES (${'session-1'}, ${LAST_USED_TIMESTAMP})
      `
      yield* sql`
        INSERT INTO session_workspace_bindings (session_id, workspace_id)
        VALUES (${'session-1'}, ${'ws-ready-1'})
      `
      return yield* listWorktreesWithWorkspaceMetadata('/repo')
    }).pipe(Effect.provide(SqliteClient.layer({ filename: ':memory:' })))

    const result = await Effect.runPromise(program)

    expect(result.worktrees[0]?.workspaceId).toBeUndefined()
    expect(result.worktrees[1]).toMatchObject({
      path: '/wt/managed/',
      workspaceId: 'ws-ready-1',
      lastUsedAt: LAST_USED_TIMESTAMP,
    })
    expect(result.worktrees[2]?.workspaceId).toBeUndefined()
    expect(result.worktrees[3]?.workspaceId).toBeUndefined()
  })
})
