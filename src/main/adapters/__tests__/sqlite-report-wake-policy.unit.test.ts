import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import * as SqlClient from 'effect/sql/SqlClient'
import * as Effect from 'effect/Effect'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import * as SqliteClient from '../../services/sqlite-client'
import { SQLITE_PREPARE_CACHE_SIZE } from '../../services/database-constants'
import {
  evaluateReportWakePolicy,
  IDLE_ANCESTOR_REPORT_NOTE,
  REPORT_WAKE_REQUIRES_ANCESTOR_MESSAGE,
} from '../sqlite-report-wake-policy'

describe('report wake policy (ADR 0030 amendment)', () => {
  let root = ''

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-report-wake-policy-'))
  })

  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true })
  })

  function runWithDb<A>(effect: (sql: SqlClient.SqlClient) => Effect.Effect<A, unknown>) {
    const layer = SqliteClient.layer({
      filename: path.join(root, 'policy.sqlite'),
      prepareCacheSize: SQLITE_PREPARE_CACHE_SIZE,
    })
    return Effect.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* sql.unsafe('CREATE TABLE sessions (id TEXT PRIMARY KEY)')
        yield* sql.unsafe(
          'CREATE TABLE session_control_states (session_id TEXT PRIMARY KEY, active_run_id TEXT)',
        )
        yield* sql.unsafe(
          'CREATE TABLE delegation_contracts (child_session_id TEXT PRIMARY KEY, state TEXT NOT NULL)',
        )
        yield* sql`INSERT INTO sessions (id) VALUES (${'queen'}), (${'worker'}), (${'sibling'})`
        return yield* effect(sql)
      }).pipe(Effect.provide(layer)),
    )
  }

  it('attaches IDLE_ANCESTOR_REPORT_NOTE when a working Worker reports passively to an idle parent', async () => {
    const result = await runWithDb((sql) =>
      Effect.gen(function* () {
        yield* sql`INSERT INTO delegation_contracts (child_session_id, state) VALUES (${'worker'}, ${'working'})`
        yield* sql`INSERT INTO session_control_states (session_id, active_run_id) VALUES (${'queen'}, ${null})`
        return yield* evaluateReportWakePolicy(sql, {
          source: {
            session_id: 'worker',
            parent_session_id: 'queen',
            hive_root_session_id: 'queen',
          },
          targetSessionIds: ['queen'],
          explicitWake: false,
          requestReply: false,
        })
      }),
    )

    expect(result).toEqual({
      refused: false,
      wake: false,
      idleAncestorNote: IDLE_ANCESTOR_REPORT_NOTE,
    })
  })

  it('omits the idle note when the parent is running or the Worker result is already in', async () => {
    const result = await runWithDb((sql) =>
      Effect.gen(function* () {
        yield* sql`INSERT INTO delegation_contracts (child_session_id, state) VALUES (${'worker'}, ${'working'})`
        yield* sql`INSERT INTO session_control_states (session_id, active_run_id) VALUES (${'queen'}, ${'run-queen'})`
        const busyParent = yield* evaluateReportWakePolicy(sql, {
          source: {
            session_id: 'worker',
            parent_session_id: 'queen',
            hive_root_session_id: 'queen',
          },
          targetSessionIds: ['queen'],
          explicitWake: false,
          requestReply: false,
        })
        yield* sql`UPDATE session_control_states SET active_run_id = NULL WHERE session_id = ${'queen'}`
        yield* sql`UPDATE delegation_contracts SET state = ${'accepted'} WHERE child_session_id = ${'worker'}`
        const acceptedWorker = yield* evaluateReportWakePolicy(sql, {
          source: {
            session_id: 'worker',
            parent_session_id: 'queen',
            hive_root_session_id: 'queen',
          },
          targetSessionIds: ['queen'],
          explicitWake: false,
          requestReply: false,
        })
        return { busyParent, acceptedWorker }
      }),
    )

    expect(result.busyParent).toEqual({ refused: false, wake: false })
    expect(result.acceptedWorker).toEqual({ refused: false, wake: false })
  })

  it('refuses explicit wake: true outside non-cancelled Worker -> parent/Queen', async () => {
    const result = await runWithDb((sql) =>
      Effect.gen(function* () {
        yield* sql`INSERT INTO delegation_contracts (child_session_id, state) VALUES (${'worker'}, ${'working'})`
        const downward = yield* evaluateReportWakePolicy(sql, {
          source: { session_id: 'queen', parent_session_id: null, hive_root_session_id: null },
          targetSessionIds: ['worker'],
          explicitWake: true,
          requestReply: false,
        })
        const sibling = yield* evaluateReportWakePolicy(sql, {
          source: {
            session_id: 'worker',
            parent_session_id: 'queen',
            hive_root_session_id: 'queen',
          },
          targetSessionIds: ['sibling'],
          explicitWake: true,
          requestReply: false,
        })
        yield* sql`UPDATE delegation_contracts SET state = ${'cancelled'} WHERE child_session_id = ${'worker'}`
        const cancelled = yield* evaluateReportWakePolicy(sql, {
          source: {
            session_id: 'worker',
            parent_session_id: 'queen',
            hive_root_session_id: 'queen',
          },
          targetSessionIds: ['queen'],
          explicitWake: true,
          requestReply: false,
        })
        return { downward, sibling, cancelled }
      }),
    )

    for (const outcome of [result.downward, result.sibling, result.cancelled]) {
      expect(outcome).toEqual({
        refused: true,
        message: REPORT_WAKE_REQUIRES_ANCESTOR_MESSAGE,
      })
    }
  })

  it('allows requestReply: true downward without refusing, and implies wake upward', async () => {
    const result = await runWithDb((sql) =>
      Effect.gen(function* () {
        yield* sql`INSERT INTO delegation_contracts (child_session_id, state) VALUES (${'worker'}, ${'working'})`
        const downwardReply = yield* evaluateReportWakePolicy(sql, {
          source: { session_id: 'queen', parent_session_id: null, hive_root_session_id: null },
          targetSessionIds: ['worker'],
          explicitWake: false,
          requestReply: true,
        })
        const upwardReply = yield* evaluateReportWakePolicy(sql, {
          source: {
            session_id: 'worker',
            parent_session_id: 'queen',
            hive_root_session_id: 'queen',
          },
          targetSessionIds: ['queen'],
          explicitWake: false,
          requestReply: true,
        })
        return { downwardReply, upwardReply }
      }),
    )

    expect(result.downwardReply).toEqual({ refused: false, wake: false })
    expect(result.upwardReply).toEqual({ refused: false, wake: true })
  })
})
