import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import * as SqlClient from 'effect/sql/SqlClient'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  UsageCostKnownSessionsService,
  UsageCostManagedWorktreesService,
} from '../../ports/usage-cost'
import {
  SqliteUsageCostKnownSessionsLive,
  SqliteUsageCostManagedWorktreesLive,
} from '../sqlite-usage-cost-managed-worktrees'
import { makeSessionLifecycleTestLayer } from './sqlite-session-lifecycle-test-support'

function makeLayer(filename: string) {
  const base = makeSessionLifecycleTestLayer(filename)
  return Layer.mergeAll(
    base,
    SqliteUsageCostManagedWorktreesLive.pipe(Layer.provide(base)),
    SqliteUsageCostKnownSessionsLive.pipe(Layer.provide(base)),
  )
}

describe('SQLite Usage & Cost managed worktrees', () => {
  let temporaryRoot = ''

  beforeEach(async () => {
    temporaryRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-usage-cost-worktrees-'))
  })

  afterEach(async () => {
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  it('lists every managed worktree with its project, whatever its lifecycle', async () => {
    const layer = makeLayer(path.join(temporaryRoot, 'worktrees.sqlite'))
    const worktrees = await Effect.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        const now = Date.now()
        for (const [id, state] of [
          ['removed-folder', 'ready'],
          ['being-made', 'pending'],
        ] as const) {
          yield* sql`
            INSERT INTO workspace_resources
              (id, project_path, kind, working_path, lifecycle_state, created_at, updated_at)
            VALUES (${id}, ${'/projects/alpha'}, ${'managed-worktree'},
              ${`/home/dev/.openwaggle/worktrees/alpha/${id}`}, ${state}, ${now}, ${now})
          `
        }
        return yield* (yield* UsageCostManagedWorktreesService).list()
      }).pipe(Effect.provide(layer)),
    )

    expect(worktrees.toSorted((a, b) => a.workingPath.localeCompare(b.workingPath))).toEqual([
      {
        workingPath: '/home/dev/.openwaggle/worktrees/alpha/being-made',
        projectPath: '/projects/alpha',
      },
      {
        workingPath: '/home/dev/.openwaggle/worktrees/alpha/removed-folder',
        projectPath: '/projects/alpha',
      },
    ])
  })

  it('names each Session with a Pi file, its title and its managed worktree branch', async () => {
    const layer = makeLayer(path.join(temporaryRoot, 'sessions.sqlite'))
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        const sessions = yield* sql<{ readonly id: string }>`SELECT id FROM sessions LIMIT 1`
        const id = sessions[0]?.id
        if (id === undefined) throw new Error('Fixture has no Session')
        const now = Date.now()
        yield* sql`UPDATE sessions SET pi_session_file = ${'/pi/a.jsonl'}, title = ${'Ship it'} WHERE id = ${id}`
        yield* sql`
          INSERT INTO workspace_resources
            (id, project_path, kind, working_path, worktree_branch, lifecycle_state, created_at, updated_at)
          VALUES (${'tree'}, ${'/projects/alpha'}, ${'managed-worktree'},
            ${'/home/dev/.openwaggle/worktrees/alpha/tree'}, ${'ow/tree'}, ${'ready'}, ${now}, ${now})
        `
        yield* sql`
          INSERT OR REPLACE INTO session_workspace_bindings (session_id, workspace_id, bound_at)
          VALUES (${id}, ${'tree'}, ${now})
        `
        return { id, known: yield* (yield* UsageCostKnownSessionsService).list() }
      }).pipe(Effect.provide(layer)),
    )
    expect(result.known).toContainEqual(
      expect.objectContaining({
        piSessionFile: '/pi/a.jsonl',
        sessionId: result.id,
        title: 'Ship it',
      }),
    )
  })
})
