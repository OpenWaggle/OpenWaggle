import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import * as SqlClient from 'effect/sql/SqlClient'
import { SESSION_TITLE_MAX_LENGTH } from '@shared/session-title'
import * as Effect from 'effect/Effect'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { SessionLifecycleRepository } from '../../ports/session-lifecycle-repository'
import {
  forkLifecycleInput,
  makeSessionLifecycleTestLayer,
  rootLifecycleInput,
} from './sqlite-session-lifecycle-test-support'

let temporaryRoot = ''

describe('SQLite Session lifecycle fork persistence', () => {
  beforeEach(async () => {
    temporaryRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-lifecycle-fork-'))
  })

  afterEach(async () => {
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  it('atomically persists a fork snapshot, inherited Workspace, and derivation provenance', async () => {
    const layer = makeSessionLifecycleTestLayer(path.join(temporaryRoot, 'fork.sqlite'))
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const repository = yield* SessionLifecycleRepository
        const response = yield* repository.execute(forkLifecycleInput())
        const replay = yield* repository.execute(forkLifecycleInput())
        const sql = yield* SqlClient.SqlClient
        const rows = yield* sql<{
          readonly workspace_id: string
          readonly source_session_id: string
          readonly source_node_id: string
          readonly position: string
          readonly active_node_id: string | null
          readonly node_count: number
        }>`
          SELECT
            session_workspace_bindings.workspace_id,
            session_derivations.source_session_id,
            session_derivations.source_node_id,
            session_derivations.position,
            sessions.last_active_node_id AS active_node_id,
            (SELECT COUNT(*) FROM session_nodes WHERE session_id = sessions.id) AS node_count
          FROM sessions
          JOIN session_workspace_bindings ON session_workspace_bindings.session_id = sessions.id
          JOIN session_derivations ON session_derivations.derived_session_id = sessions.id
          WHERE sessions.id = ${'session-fork'}
        `
        return { response, replay, row: rows[0] }
      }).pipe(Effect.provide(layer)),
    )

    expect(result.replay).toEqual({ ...result.response, replayed: true })
    expect(result.response.outcome).toEqual({
      operation: 'fork',
      effect: 'forked-session',
      sessionId: 'session-fork',
      sourceSessionId: 'session-parent',
      sourceNodeId: 'source-node',
      position: 'at',
      workspaceId: 'workspace-parent',
    })
    expect(result.row).toEqual({
      workspace_id: 'workspace-parent',
      source_session_id: 'session-parent',
      source_node_id: 'source-node',
      position: 'at',
      active_node_id: 'fork-node',
      node_count: 1,
    })
  })

  it("keeps the source Session's MCP off in the fork", async () => {
    const layer = makeSessionLifecycleTestLayer(path.join(temporaryRoot, 'mcp-off-fork.sqlite'))
    const disabled = await Effect.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* sql`
          INSERT INTO session_mcp_disabled (session_id, disabled_at)
          VALUES (${'session-parent'}, ${1})
        `
        yield* (yield* SessionLifecycleRepository).execute(forkLifecycleInput())
        return yield* sql<{ readonly session_id: string }>`
          SELECT session_id FROM session_mcp_disabled ORDER BY session_id
        `
      }).pipe(Effect.provide(layer)),
    )

    expect(disabled.map((row) => row.session_id)).toEqual(['session-fork', 'session-parent'])
  })

  it('names an untitled copy after its source Session', async () => {
    const layer = makeSessionLifecycleTestLayer(path.join(temporaryRoot, 'untitled-fork.sqlite'))
    const input = forkLifecycleInput()
    const { title: _explicitTitle, ...command } = input.request.command
    const title = await Effect.runPromise(
      Effect.gen(function* () {
        const repository = yield* SessionLifecycleRepository
        yield* repository.execute({ ...input, request: { ...input.request, command } })
        const sql = yield* SqlClient.SqlClient
        const rows = yield* sql<{ readonly title: string }>`
          SELECT title FROM sessions WHERE id = ${'session-fork'}
        `
        return rows[0]?.title
      }).pipe(Effect.provide(layer)),
    )

    expect(title).toBe('Parent (copy)')
  })

  // A Session still owed its title gets it from its next message; a fork of it is owed one too.
  it.each(['New session', 'New session (fork)'])(
    'leaves a fork of a Session titled %s owed its title',
    async (sourceTitle) => {
      const layer = makeSessionLifecycleTestLayer(path.join(temporaryRoot, 'default-fork.sqlite'))
      const input = forkLifecycleInput()
      const { title: _explicitTitle, ...command } = input.request.command
      const row = await Effect.runPromise(
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient
          yield* sql`UPDATE sessions SET title = ${sourceTitle} WHERE id = ${'session-parent'}`
          yield* (yield* SessionLifecycleRepository).execute({
            ...input,
            request: { ...input.request, command },
          })
          const rows = yield* sql<{ readonly title: string; readonly title_source: string }>`
            SELECT title, title_source FROM sessions WHERE id = ${'session-fork'}
          `
          return rows[0]
        }).pipe(Effect.provide(layer)),
      )

      expect(row).toEqual({ title: 'New session', title_source: 'default' })
    },
  )

  it('does not stack copy markers when a copy is copied again', async () => {
    const layer = makeSessionLifecycleTestLayer(path.join(temporaryRoot, 'copy-of-copy.sqlite'))
    const input = forkLifecycleInput()
    const { title: _explicitTitle, ...command } = input.request.command
    const title = await Effect.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* sql`UPDATE sessions SET title = ${'Parent (fork)'} WHERE id = ${'session-parent'}`
        const repository = yield* SessionLifecycleRepository
        yield* repository.execute({ ...input, request: { ...input.request, command } })
        const rows = yield* sql<{ readonly title: string }>`
          SELECT title FROM sessions WHERE id = ${'session-fork'}
        `
        return rows[0]?.title
      }).pipe(Effect.provide(layer)),
    )

    expect(title).toBe('Parent (copy)')
  })

  it('keeps a copy name of a long emoji title within the title limit', async () => {
    const layer = makeSessionLifecycleTestLayer(path.join(temporaryRoot, 'long-title.sqlite'))
    const input = forkLifecycleInput()
    const { title: _explicitTitle, ...command } = input.request.command
    const longTitle = `${'a'.repeat(SESSION_TITLE_MAX_LENGTH - 12)}${'😀'.repeat(6)}`
    const title = await Effect.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* sql`UPDATE sessions SET title = ${longTitle} WHERE id = ${'session-parent'}`
        const repository = yield* SessionLifecycleRepository
        yield* repository.execute({ ...input, request: { ...input.request, command } })
        const rows = yield* sql<{ readonly title: string }>`
          SELECT title FROM sessions WHERE id = ${'session-fork'}
        `
        return rows[0]?.title ?? ''
      }).pipe(Effect.provide(layer)),
    )

    expect(title.length).toBeLessThanOrEqual(SESSION_TITLE_MAX_LENGTH)
    expect(title.endsWith('😀 (copy)')).toBe(true)
  })

  it('rejects idempotency-key reuse with a different lifecycle command', async () => {
    const layer = makeSessionLifecycleTestLayer(path.join(temporaryRoot, 'idempotency.sqlite'))
    const error = await Effect.runPromise(
      Effect.gen(function* () {
        const repository = yield* SessionLifecycleRepository
        const input = rootLifecycleInput('create')
        yield* repository.execute(input)
        return yield* repository
          .execute({
            ...input,
            request: {
              ...input.request,
              command: { ...input.request.command, title: 'Different root' },
            },
          })
          .pipe(Effect.flip)
      }).pipe(Effect.provide(layer)),
    )

    expect(error).toMatchObject({
      _tag: 'SessionLifecycleRepositoryError',
      operation: 'idempotency-key-reused',
    })
  })
  // A fork of a Chat makes a Chat folder of its own (`mayMakeChat`): the person, or a Scheduled task
  // acting for them within limits that reach every project, may. A scope naming projects may not.
  it.each([
    ['catalog-wide', { all: true }, 'forked-session'],
    ['project-scoped', { projectPaths: ['/projects/app'] }, 'rejected'],
  ] as const)(
    'answers a fork of a Chat by a %s local user with: %s',
    async (_name, scope, effect) => {
      const layer = makeSessionLifecycleTestLayer(path.join(temporaryRoot, 'chat-fork.sqlite'))
      const input = forkLifecycleInput()
      const rejected = effect === 'rejected'
      const outcome = await Effect.runPromise(
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient
          yield* sql`UPDATE sessions SET project_path = NULL WHERE id = ${'session-parent'}`
          yield* sql`UPDATE workspace_resources SET project_path = NULL, kind = 'chat-folder'
            WHERE id = ${'workspace-parent'}`
          const repository = yield* SessionLifecycleRepository
          const result = yield* Effect.exit(
            repository.execute({
              ...input,
              callerId: 'local-user:schedule',
              callerAuthorityScope: scope,
            }),
          )
          const rows = yield* sql<{ readonly authority_scope_snapshot_json: string | null }>`
            SELECT authority_scope_snapshot_json FROM session_execution_profiles
            WHERE session_id = ${'session-fork'}`
          return { result, rows }
        }).pipe(Effect.provide(layer)),
      )
      if (rejected) {
        expect(outcome.result._tag).toBe('Failure')
        expect(outcome.rows).toEqual([])
        return
      }
      expect(outcome.result._tag).toBe('Success')
      expect(outcome.rows).toEqual([{ authority_scope_snapshot_json: null }])
    },
  )
})
