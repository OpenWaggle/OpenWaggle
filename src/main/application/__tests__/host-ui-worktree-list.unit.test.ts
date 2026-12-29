import * as Effect from 'effect/Effect'
import * as SqlClient from 'effect/sql/SqlClient'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { listReadyManagedWorktreesForProject } from '../../adapters/sqlite-ready-managed-worktrees'
import {
  SessionWorkspaceResourceRepository,
  type SessionWorkspaceResourceRepositoryShape,
} from '../../ports/session-workspace-resource-repository'
import * as SqliteClient from '../../services/sqlite-client'

const listWorktreesMock = vi.fn()

vi.mock('../../services/git/git-host-operations', () => ({
  listWorktrees: (projectPath: string) => listWorktreesMock(projectPath),
}))

import { listWorktreesWithWorkspaceMetadata } from '../host-ui-worktree-list'

const LAST_USED_TIMESTAMP = 1_700_000_123
const OLDER_TIMESTAMP = 1_700_000_000

function fakeRepo(
  listReady: NonNullable<
    SessionWorkspaceResourceRepositoryShape['listReadyManagedWorktreesForProject']
  >,
) {
  const unavailable = () => Effect.fail(new Error('unused in test'))
  return {
    getById: unavailable,
    countBindings: unavailable,
    countActiveBindings: unavailable,
    getBound: unavailable,
    getOwnedChatFolderPath: unavailable,
    countOwnedChatFolders: unavailable,
    countManagedWorktreeBindings: unavailable,
    listManagedWorktreeRemovalCandidates: unavailable,
    admitManagedWorktreeRemoval: unavailable,
    listWorkspaceOccupants: unavailable,
    finalizeManagedWorktreeRemoval: unavailable,
    listReadyManagedWorktreesForProject: listReady,
  } satisfies SessionWorkspaceResourceRepositoryShape
}

describe('listWorktreesWithWorkspaceMetadata', () => {
  beforeEach(() => {
    listWorktreesMock.mockReset()
  })

  it('returns plain git worktrees when SessionWorkspaceResourceRepository is unavailable', async () => {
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

  it('attaches workspaceId only to ready, non-prunable managed worktrees of the active project', async () => {
    listWorktreesMock.mockReturnValue(
      Effect.succeed({
        worktrees: [
          { path: '/repo', branch: 'main', head: 'aaa', isMain: true },
          { path: '/wt/managed/', branch: 'ow/fix-bug', head: 'bbb', isMain: false },
          { path: '/wt/prunable', branch: 'ow/gone', head: 'eee', isMain: false, prunable: true },
          { path: '/wt/other-project', branch: 'ow/other', head: 'fff', isMain: false },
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
          project_path TEXT NOT NULL,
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
        INSERT INTO workspace_resources (id, project_path, kind, working_path, lifecycle_state, updated_at)
        VALUES
          (${'ws-ready-1'}, ${'/repo'}, ${'managed-worktree'}, ${'/wt/managed'}, ${'ready'}, ${OLDER_TIMESTAMP}),
          (${'ws-prunable'}, ${'/repo'}, ${'managed-worktree'}, ${'/wt/prunable'}, ${'ready'}, ${LAST_USED_TIMESTAMP}),
          (${'ws-other-proj'}, ${'/repo/sub'}, ${'managed-worktree'}, ${'/wt/other-project'}, ${'ready'}, ${LAST_USED_TIMESTAMP}),
          (${'ws-pending'}, ${'/repo'}, ${'managed-worktree'}, ${'/wt/pending'}, ${'pending'}, ${LAST_USED_TIMESTAMP}),
          (${'ws-main-ignored'}, ${'/repo'}, ${'managed-worktree'}, ${'/repo'}, ${'ready'}, ${LAST_USED_TIMESTAMP})
      `
      yield* sql`
        INSERT INTO sessions (id, updated_at) VALUES (${'session-1'}, ${LAST_USED_TIMESTAMP})
      `
      yield* sql`
        INSERT INTO session_workspace_bindings (session_id, workspace_id)
        VALUES (${'session-1'}, ${'ws-ready-1'})
      `
      return yield* listWorktreesWithWorkspaceMetadata('/repo').pipe(
        Effect.provideService(
          SessionWorkspaceResourceRepository,
          fakeRepo((projectPath) => listReadyManagedWorktreesForProject(sql, projectPath)),
        ),
      )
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
    expect(result.worktrees[4]?.workspaceId).toBeUndefined()
    expect(result.worktrees[5]?.workspaceId).toBeUndefined()
  })
})
