import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type * as SqlClient from 'effect/sql/SqlClient'
import * as Effect from 'effect/Effect'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DesktopNotificationFacts } from '../../ports/desktop-notification-facts'
import {
  insertSession,
  withMigrationDatabase,
} from '../../services/__tests__/database-migrations.test-harness'
import { runMigrations } from '../../services/database-migration-runner'
import { SqliteDesktopNotificationFactsLive } from '../sqlite-desktop-notification-facts'

let tmpRoot = ''

function insertRun(
  sql: SqlClient.SqlClient,
  input: { id: string; sessionId: string; status: string; intent: object; updatedAt: number },
) {
  return sql`
    INSERT INTO session_runs (id, session_id, status, intent_json, created_at, updated_at)
    VALUES (${input.id}, ${input.sessionId}, ${input.status}, ${JSON.stringify(input.intent)},
      ${1}, ${input.updatedAt})
  `
}

function withFacts<A>(
  seed: (sql: SqlClient.SqlClient) => Effect.Effect<unknown, unknown>,
  use: (facts: typeof DesktopNotificationFacts.Service) => Effect.Effect<A, unknown>,
) {
  return withMigrationDatabase(tmpRoot, (sql) =>
    Effect.gen(function* () {
      yield* runMigrations()
      yield* seed(sql)
      const facts = yield* Effect.provide(
        DesktopNotificationFacts,
        SqliteDesktopNotificationFactsLive,
      )
      return yield* use(facts)
    }),
  )
}

describe('SqliteDesktopNotificationFactsLive', () => {
  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'desktop-notification-facts-'))
  })
  afterEach(async () => {
    await fs.rm(tmpRoot, { recursive: true, force: true })
  })

  it('reads every fact against the real schema', async () => {
    const result = await withFacts(
      () => Effect.void,
      (facts) =>
        Effect.all({
          session: facts.session('missing'),
          run: facts.run('missing', 'run'),
          visit: facts.lastVisitedAt('missing'),
          stuck: facts.stuckWorkerIds(),
          lost: facts.runsInterruptedByHostLossSince(0),
          hiveRoot: facts.hiveRootSessionId('missing'),
          hive: facts.hiveActivity('missing', 'run'),
          active: facts.activeWorkerRunCount(),
        }),
    )
    expect(result).toEqual({
      session: null,
      run: null,
      visit: null,
      stuck: [],
      lost: [],
      hiveRoot: 'missing',
      active: 0,
      hive: {
        rootRunning: false,
        workersRunning: false,
        wakeComing: false,
        limitedWakeComing: false,
        runStartedWhileWorkersRan: false,
      },
    })
  })

  it("counts agent-made Sessions toward Active Workers, never the person's own running Sessions", async () => {
    const active = await withFacts(
      (sql) =>
        Effect.gen(function* () {
          for (const id of ['person-root', 'agent-launched']) {
            yield* insertSession(sql, id)
            yield* insertRun(sql, {
              id: `run-${id}`,
              sessionId: id,
              status: 'active',
              intent: { callerId: 'gui:local-user', idempotencyKey: id },
              updatedAt: 1,
            })
            yield* sql`
              INSERT INTO session_control_states (
                session_id, state_revision, active_run_id, queue_state, queue_revision, updated_at
              ) VALUES (${id}, ${1}, ${`run-${id}`}, ${'running'}, ${0}, ${1})
            `
          }
          yield* sql`INSERT INTO session_agent_origins (session_id, caller_id, created_at)
            VALUES ('agent-launched', 'session-agent:queen:run-1', 1)`
        }),
      (facts) => facts.activeWorkerRunCount(),
    )
    expect(active).toBe(1)
  })

  it("reads a root Session, its Run's caller, the visit receipt and Runs lost with the Host", async () => {
    const result = await withFacts(
      (sql) =>
        Effect.gen(function* () {
          yield* insertSession(sql, 'root')
          yield* insertRun(sql, {
            id: 'run-person',
            sessionId: 'root',
            status: 'completed',
            intent: { callerId: 'gui:local-user', idempotencyKey: 'a' },
            updatedAt: 5,
          })
          yield* insertRun(sql, {
            id: 'run-agent',
            sessionId: 'root',
            status: 'interrupted-by-host-loss',
            intent: { callerId: 'session-agent:queen:run-1', idempotencyKey: 'b' },
            updatedAt: 20,
          })
          yield* sql`INSERT INTO session_visit_receipts (session_id, last_visited_at, updated_at)
            VALUES ('root', 42, 42)`
        }),
      (facts) =>
        Effect.all({
          session: facts.session('root'),
          person: facts.run('root', 'run-person'),
          agent: facts.run('root', 'run-agent'),
          visit: facts.lastVisitedAt('root'),
          lost: facts.runsInterruptedByHostLossSince(10),
        }),
    )
    expect(result).toEqual({
      session: expect.objectContaining({
        sessionId: 'root',
        title: 'Older session',
        archived: false,
        parentSessionId: null,
      }),
      person: {
        originCallerId: 'gui:local-user',
        scheduledTaskPolicy: null,
        interruptedByCallerId: null,
        startedAt: 1,
      },
      agent: {
        originCallerId: 'session-agent:queen:run-1',
        scheduledTaskPolicy: null,
        interruptedByCallerId: null,
        startedAt: 1,
      },
      visit: 42,
      lost: [{ sessionId: 'root', runId: 'run-agent' }],
    })
  })

  it('reads a Hive wake by the origin of the Run it acts for, and who stopped it', async () => {
    const result = await withFacts(
      (sql) =>
        Effect.gen(function* () {
          yield* insertSession(sql, 'root')
          yield* sql`
            INSERT INTO session_runs (id, session_id, status, intent_json, created_at, updated_at)
            VALUES
              (${'run-ask'}, ${'root'}, ${'completed'},
                ${JSON.stringify({ callerId: 'session-agent:other:run-1' })}, ${5000}, ${5000}),
              (${'run-wake'}, ${'root'}, ${'interrupted'},
                ${JSON.stringify({ callerId: 'local-user', hiveWake: true })}, ${5100}, ${5100})
          `
          yield* sql`
            UPDATE session_runs SET interrupted_by_caller_id = ${'profile:mcp'}
            WHERE id = ${'run-wake'}
          `
        }),
      (facts) =>
        Effect.all({
          wake: facts.run('root', 'run-wake'),
          latest: facts.latestRun('root'),
          none: facts.latestRun('missing'),
        }),
    )
    expect(result).toEqual({
      wake: {
        originCallerId: 'session-agent:other:run-1',
        scheduledTaskPolicy: null,
        interruptedByCallerId: 'profile:mcp',
        startedAt: 5100,
      },
      latest: { runId: 'run-wake', status: 'interrupted', hiveWake: true },
      none: null,
    })
  })

  it('lists settled Runs since a cutoff in settlement order, excluding live, host-loss, and older Runs (#692)', async () => {
    const settled = await withFacts(
      (sql) =>
        Effect.gen(function* () {
          yield* insertSession(sql, 'root')
          yield* insertRun(sql, {
            id: 'run-old',
            sessionId: 'root',
            status: 'completed',
            intent: { callerId: 'gui:local-user' },
            updatedAt: 99,
          })
          yield* insertRun(sql, {
            id: 'run-active',
            sessionId: 'root',
            status: 'active',
            intent: { callerId: 'gui:local-user' },
            updatedAt: 150,
          })
          yield* insertRun(sql, {
            id: 'run-host-loss',
            sessionId: 'root',
            status: 'interrupted-by-host-loss',
            intent: { callerId: 'gui:local-user' },
            updatedAt: 150,
          })
          yield* insertRun(sql, {
            id: 'run-timeout',
            sessionId: 'root',
            status: 'interrupted-by-interaction-timeout',
            intent: { callerId: 'gui:local-user' },
            updatedAt: 140,
          })
          yield* insertRun(sql, {
            id: 'run-completed',
            sessionId: 'root',
            status: 'completed',
            intent: { callerId: 'gui:local-user' },
            updatedAt: 100,
          })
          yield* insertRun(sql, {
            id: 'run-failed',
            sessionId: 'root',
            status: 'failed',
            intent: { callerId: 'gui:local-user' },
            updatedAt: 120,
          })
          yield* insertRun(sql, {
            id: 'run-interrupted',
            sessionId: 'root',
            status: 'interrupted',
            intent: { callerId: 'gui:local-user', hiveWake: true },
            updatedAt: 130,
          })
        }),
      (facts) => facts.settledRunsSince(100),
    )

    expect(settled).toEqual([
      {
        sessionId: 'root',
        runId: 'run-completed',
        terminalStatus: 'completed',
        hiveWake: false,
        updatedAt: 100,
      },
      {
        sessionId: 'root',
        runId: 'run-failed',
        terminalStatus: 'failed',
        hiveWake: false,
        updatedAt: 120,
      },
      {
        sessionId: 'root',
        runId: 'run-interrupted',
        terminalStatus: 'interrupted',
        hiveWake: true,
        updatedAt: 130,
      },
      {
        sessionId: 'root',
        runId: 'run-timeout',
        terminalStatus: 'interrupted-by-interaction-timeout',
        hiveWake: false,
        updatedAt: 140,
      },
    ])
  })
})
