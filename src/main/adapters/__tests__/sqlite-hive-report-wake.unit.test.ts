import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import * as SqlClient from 'effect/sql/SqlClient'
import * as Effect from 'effect/Effect'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { reportWakeTargets } from '../sqlite-hive-report-wake'
import {
  candidate,
  type HiveWakeTestServices,
  insertParentRun,
  runHiveWakeTest,
  settleParentRun,
  WORKER_AGENT,
} from './sqlite-hive-parent-wake-test-support'

/** The Worker's Delegation and the state of the Run that reported. */
function setWorker(
  sql: SqlClient.SqlClient,
  input: { readonly delegation: string; readonly run?: string },
) {
  return Effect.gen(function* () {
    yield* sql`
      UPDATE delegation_contracts SET state = ${input.delegation}
      WHERE id = ${'delegation-worker'}
    `
    yield* sql`
      UPDATE session_runs SET status = ${input.run ?? 'completed'} WHERE id = ${'run-worker'}
    `
  })
}

/**
 * The Worker's agent in `run-worker` reports to `target`, as `hive report` records it; `before`
 * records it as a delivery from before reports could wake (migration 90).
 */
function report(
  sql: SqlClient.SqlClient,
  input: {
    readonly id: string
    readonly target?: string
    readonly at?: number
    readonly before?: true
    readonly wake?: true
  },
) {
  return Effect.gen(function* () {
    yield* sql`
      INSERT INTO cross_session_reports (
        id, correlation_id, source_session_id, source_run_id, authored_by, content,
        request_reply, wake, created_at
      ) VALUES (
        ${input.id}, ${`correlation-${input.id}`}, ${'session-worker'}, ${'run-worker'},
        ${WORKER_AGENT}, ${'Jira news: Test 2 is accepted.'}, ${0}, ${input.wake ? 1 : 0},
        ${input.at ?? 3000}
      )
    `
    yield* sql`
      INSERT INTO cross_session_report_deliveries (
        report_id, target_session_id, status, created_at, may_wake
      ) VALUES (
        ${input.id}, ${input.target ?? 'session-parent'}, ${'pending'}, ${input.at ?? 3000},
        ${input.before ? 0 : 1}
      )
    `
  })
}

function markReportRead(sql: SqlClient.SqlClient, reportId: string) {
  return sql`
    UPDATE cross_session_report_deliveries
    SET status = ${'delivered'}, delivered_run_id = ${'run-parent'},
      delivered_item_id = ${'item-read'}, delivered_at = ${3050}
    WHERE report_id = ${reportId}
  `
}

/**
 * A Worker whose result is already in has no result left to send: a Run its parent's agent did
 * not start (a Heartbeat, the person) ends without a Worker update. Its report up the Hive wakes
 * an idle parent or Queen once that Run has ended (ADR 0030, amended 2026-12-04).
 */
describe('Hive wake: a report from a Worker whose result is in', () => {
  let root: string

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-hive-report-wake-'))
  })

  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true })
  })

  const run = <A, E>(effect: Effect.Effect<A, E, HiveWakeTestServices>) =>
    runHiveWakeTest(root, effect)

  it.each(['accepted', 'ready_for_review'])(
    'wakes the idle parent for a %s Worker’s report once its Run ended',
    async (delegation) => {
      const result = await run(
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient
          yield* settleParentRun(sql)
          yield* setWorker(sql, { delegation, run: 'active' })
          yield* report(sql, { id: 'report-news' })
          const whileRunning = yield* candidate()
          yield* setWorker(sql, { delegation })
          return {
            whileRunning,
            ended: yield* candidate(),
            targets: yield* reportWakeTargets(sql, { sessionId: 'session-worker' }),
          }
        }),
      )

      // A report never wakes anyone while the Run that sent it goes on.
      expect(result.whileRunning).toBeUndefined()
      expect(result.ended).toMatchObject({
        parentSessionId: 'session-parent',
        latestRunId: 'run-parent',
        callerId: 'local-user',
        triggerCallerIds: [WORKER_AGENT],
      })
      expect(result.targets).toEqual(['session-parent'])
    },
  )

  it.each(['working', 'revision_requested', 'needs_attention', 'cancelled'])(
    'leaves a %s Worker’s report for the parent’s next Run',
    async (delegation) => {
      const result = await run(
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient
          yield* settleParentRun(sql)
          yield* setWorker(sql, { delegation })
          yield* report(sql, { id: 'report-progress' })
          return {
            candidate: yield* candidate(),
            targets: yield* reportWakeTargets(sql, { sessionId: 'session-worker' }),
          }
        }),
      )

      // A Worker on its task answers with its result; a cancelled one is closed.
      expect(result).toEqual({ candidate: undefined, targets: [] })
    },
  )

  it('never wakes for a report recorded before reports could wake', async () => {
    const result = await run(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* settleParentRun(sql)
        yield* setWorker(sql, { delegation: 'accepted' })
        // Left pending for weeks, such as "PR 435 is ready to merge": news too old to act on.
        yield* report(sql, { id: 'report-old', before: true })
        return {
          candidate: yield* candidate(),
          targets: yield* reportWakeTargets(sql, { sessionId: 'session-worker' }),
        }
      }),
    )

    expect(result).toEqual({ candidate: undefined, targets: [] })
  })

  it('wakes only for a report no Run read, and only once', async () => {
    const result = await run(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* settleParentRun(sql, { status: 'interrupted' })
        yield* setWorker(sql, { delegation: 'accepted' })
        yield* report(sql, { id: 'report-news' })
        // The person stopped the parent's last Run: they took over.
        const afterStop = yield* candidate()
        yield* sql`UPDATE session_runs SET status = ${'completed'} WHERE id = ${'run-parent'}`
        yield* insertParentRun(sql, { id: 'run-wake', status: 'failed', hiveWake: true })
        // A wake Run that started after the report ends its claim, even when it failed.
        const afterWake = yield* candidate()
        yield* sql`DELETE FROM session_runs WHERE id = ${'run-wake'}`
        yield* markReportRead(sql, 'report-news')
        return { afterStop, afterWake, afterRead: yield* candidate() }
      }),
    )

    expect(result).toEqual({ afterStop: undefined, afterWake: undefined, afterRead: undefined })
  })

  it('asks for a wake at the end of a later Run for a report an unsettled Run sent', async () => {
    const result = await run(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* settleParentRun(sql)
        // `run-worker` reported, then a replace displaced it, so its end asked for no wake.
        yield* setWorker(sql, { delegation: 'accepted', run: 'interrupted' })
        yield* report(sql, { id: 'report-news' })
        yield* sql`
          INSERT INTO session_runs (id, session_id, status, intent_json, created_at, updated_at)
          VALUES (
            ${'run-worker-next'}, ${'session-worker'}, ${'completed'},
            ${JSON.stringify({ callerId: 'local-user' })}, ${3100}, ${3200}
          )
        `
        return {
          candidate: yield* candidate(),
          targets: yield* reportWakeTargets(sql, { sessionId: 'session-worker' }),
        }
      }),
    )

    expect(result.candidate).toMatchObject({ triggerCallerIds: [WORKER_AGENT] })
    expect(result.targets).toEqual(['session-parent'])
  })

  it('wakes only the Worker’s own parent or Queen', async () => {
    const result = await run(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* settleParentRun(sql)
        yield* setWorker(sql, { delegation: 'accepted' })
        // A report to a Session outside its line, such as another Hive's Queen.
        yield* sql`
          INSERT INTO sessions (id, pi_session_id, project_path, title, created_at, updated_at)
          VALUES (${'session-peer'}, ${'pi-peer'}, ${'/project'}, ${'Peer'}, ${1000}, ${1000})
        `
        yield* report(sql, { id: 'report-peer', target: 'session-peer' })
        return yield* reportWakeTargets(sql, { sessionId: 'session-worker' })
      }),
    )

    expect(result).toEqual([])
  })

  it.each(['working', 'revision_requested', 'needs_attention', 'ready_for_review', 'accepted'])(
    'wakes the idle parent immediately while a %s Worker runs when wake = 1',
    async (delegation) => {
      const result = await run(
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient
          yield* settleParentRun(sql)
          yield* setWorker(sql, { delegation, run: 'active' })
          yield* report(sql, { id: 'report-urgent', wake: true })
          return {
            whileRunning: yield* candidate(),
            targets: yield* reportWakeTargets(sql, { sessionId: 'session-worker' }),
          }
        }),
      )

      expect(result.whileRunning).toMatchObject({
        parentSessionId: 'session-parent',
        triggerCallerIds: [WORKER_AGENT],
      })
      expect(result.targets).toEqual(['session-parent'])
    },
  )

  it('never wakes for a cancelled Worker even when wake = 1', async () => {
    const result = await run(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* settleParentRun(sql)
        yield* setWorker(sql, { delegation: 'cancelled', run: 'active' })
        yield* report(sql, { id: 'report-cancelled', wake: true })
        return {
          candidate: yield* candidate(),
          targets: yield* reportWakeTargets(sql, { sessionId: 'session-worker' }),
        }
      }),
    )

    expect(result).toEqual({ candidate: undefined, targets: [] })
  })
})
