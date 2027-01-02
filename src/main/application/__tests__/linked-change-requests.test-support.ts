import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { SessionId } from '@shared/types/brand'
import type { SessionHostEventPayload } from '@shared/types/session-host-event'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as ManagedRuntime from 'effect/ManagedRuntime'
import * as SqlClient from 'effect/sql/SqlClient'
import { afterEach, beforeEach } from 'vitest'
import { SqliteChangeRequestWatchRepositoryLive } from '../../adapters/sqlite-change-request-watch-repository'
import { SqliteLinkedChangeRequestRepositoryLive } from '../../adapters/sqlite-linked-change-request-repository'
import { SqliteLinkedIssueRepositoryLive } from '../../adapters/sqlite-linked-issue-repository'
import type { ChangeRequestWatchRepository } from '../../ports/change-request-watch-repository'
import type { LinkedChangeRequestRepository } from '../../ports/linked-change-request-repository'
import type { LinkedIssueRepository } from '../../ports/linked-issue-repository'
import { SQLITE_PREPARE_CACHE_SIZE } from '../../services/database-constants'
import { runMigrations } from '../../services/database-migration-runner'
import { APP_MIGRATIONS } from '../../services/database-migrations'
import * as SqliteClient from '../../services/sqlite-client'
import { subscribeSessionHostEvents } from '../../session-host/session-host-events'
import { listSessionLinkedChangeRequests } from '../linked-change-requests'

export const REQUEST_URL = 'https://github.com/o/r/pull/12'
/** The managed worktree Session `worker` works in. */
export const WORKTREE = '/worktrees/feature'
/** The shared checkout Session `local` works in. */
export const CHECKOUT = '/project'

interface LinkDatabaseState {
  root: string
  runtime: ReturnType<typeof makeRuntime> | null
  statements: number
  events: string[]
  stopEvents: () => void
}

const state: LinkDatabaseState = {
  root: '',
  runtime: null,
  statements: 0,
  events: [],
  stopEvents: () => undefined,
}

/** A SqlClient that counts the statements the repository sends. */
function countingSql(sql: SqlClient.SqlClient) {
  return new Proxy(sql, {
    apply(target, thisArgument, args) {
      state.statements += 1
      return Reflect.apply(target, thisArgument, args)
    },
  })
}

/** Sessions `worker` (own worktree), `local` (shared checkout), `other` and `fork`. */
const seedSessions = Effect.gen(function* () {
  yield* runMigrations(APP_MIGRATIONS)
  const sql = yield* SqlClient.SqlClient
  yield* sql.unsafe('PRAGMA foreign_keys = ON')
  for (const id of ['worker', 'local', 'other', 'fork']) {
    yield* sql`
      INSERT INTO sessions (id, pi_session_id, title, created_at, updated_at)
      VALUES (${id}, ${`pi-${id}`}, ${id}, ${1}, ${1})
    `
  }
  yield* sql`
    INSERT INTO workspace_resources (
      id, project_path, kind, working_path, lifecycle_state, created_at, updated_at
    ) VALUES
      (${'worktree'}, ${'/project'}, ${'managed-worktree'}, ${WORKTREE}, ${'ready'}, 1, 1),
      (${'checkout'}, ${'/project'}, ${'local'}, ${CHECKOUT}, ${'ready'}, 1, 1)
  `
  yield* sql`
    INSERT INTO session_workspace_bindings (session_id, workspace_id, bound_at)
    VALUES (${'worker'}, ${'worktree'}, 1), (${'local'}, ${'checkout'}, 1)
  `
})

function makeRuntime(filename: string) {
  const sqlite = SqliteClient.layer({ filename, prepareCacheSize: SQLITE_PREPARE_CACHE_SIZE })
  const counted = Layer.effect(
    SqlClient.SqlClient,
    SqlClient.SqlClient.pipe(Effect.map(countingSql)),
  ).pipe(Layer.provide(sqlite))
  return ManagedRuntime.make(
    Layer.mergeAll(
      SqliteLinkedChangeRequestRepositoryLive,
      SqliteLinkedIssueRepositoryLive,
      SqliteChangeRequestWatchRepositoryLive,
    ).pipe(
      Layer.provide(counted),
      Layer.provideMerge(Layer.effectDiscard(seedSessions).pipe(Layer.provide(sqlite))),
      Layer.provideMerge(sqlite),
    ),
  )
}

export function runLinks<A, E>(
  effect: Effect.Effect<
    A,
    E,
    | LinkedChangeRequestRepository
    | LinkedIssueRepository
    | ChangeRequestWatchRepository
    | SqlClient.SqlClient
  >,
) {
  if (!state.runtime) throw new Error('The link database is not open.')
  return state.runtime.runPromise(effect)
}

/** A Run of `session` started with this idempotency key, as `callerId`. */
export function insertRun(
  session: string,
  runId: string,
  idempotencyKey: string,
  callerId: string,
) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    yield* sql`
      INSERT INTO session_runs (id, session_id, status, intent_json, created_at, updated_at)
      VALUES (${runId}, ${session}, ${'active'},
        ${JSON.stringify({ callerId, idempotencyKey })}, ${1}, ${1})
    `
  })
}

/** The URLs of a Session's links, oldest first. */
export function linkedUrls(sessionId: string) {
  return runLinks(listSessionLinkedChangeRequests(SessionId(sessionId))).then((links) =>
    links.map((link) => link.identity.url),
  )
}

/** The Sessions `session-change-requests-changed` named, in order. */
export function changedSessions() {
  return state.events
}

export function forgetChangedSessions() {
  state.events = []
}

/** Statements the repository sent since the count was last reset. */
export function statementCount() {
  return state.statements
}

export function resetStatementCount() {
  state.statements = 0
}

/** A fresh migrated database for each test, and the Host events it publishes. */
export function useLinkDatabase() {
  beforeEach(async () => {
    state.root = await fs.mkdtemp(path.join(os.tmpdir(), 'ow-linked-change-requests-'))
    state.runtime = makeRuntime(path.join(state.root, 'links.sqlite'))
    state.events = []
    state.stopEvents = subscribeSessionHostEvents((payload: SessionHostEventPayload) => {
      if (payload.kind === 'session-change-requests-changed') state.events.push(payload.sessionId)
    })
  })

  afterEach(async () => {
    state.stopEvents()
    await state.runtime?.dispose()
    state.runtime = null
    await fs.rm(state.root, { recursive: true, force: true })
  })
}
