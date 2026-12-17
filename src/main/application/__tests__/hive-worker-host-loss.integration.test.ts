import path from 'node:path'
import * as SqlClient from 'effect/sql/SqlClient'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { describe, expect, it } from 'vitest'
import {
  QUEEN_CALLER_ID,
  seedHiveWorker,
} from '../../adapters/__tests__/hive-worker-cleanup-fixture'
import { attentionCauseSql } from '../../adapters/sqlite-hive-next-actor-facts'
import { selectHiveParentWakeCandidate } from '../../adapters/sqlite-hive-parent-wake-candidate'
import { SqliteSessionHostRecoveryRepositoryLive } from '../../adapters/sqlite-session-host-recovery-repository'
import { HOST_LOSS_WAKE_WINDOW_MS } from '../../adapters/sqlite-worker-host-loss-settlement'
import { SessionHostRecoveryRepository } from '../../ports/session-host-recovery-repository'
import {
  commandHostLayer,
  seedQueenAuthority,
  useHiveHostTestContext,
} from './hive-worker-cleanup-host.test-harness'

const RESTARTED_AT = 10 * HOST_LOSS_WAKE_WINDOW_MS
const RECENT = RESTARTED_AT - HOST_LOSS_WAKE_WINDOW_MS / 4
const LONG_AGO = RESTARTED_AT - 2 * HOST_LOSS_WAKE_WINDOW_MS

interface LostRun {
  readonly delegationState: 'working' | 'ready_for_review'
  /** When the Worker's transcript last changed before the Host stopped. */
  readonly lastEntryAt: number
  /** Who sent the lost Run. */
  readonly callerId?: string
  /** The Queen was running too when the Host stopped. */
  readonly queenRunning?: boolean
}

function seedLostRun(sql: SqlClient.SqlClient, lost: LostRun) {
  return Effect.gen(function* () {
    yield* sql.unsafe(
      'CREATE TABLE IF NOT EXISTS session_nodes (id TEXT PRIMARY KEY, session_id TEXT, timestamp_ms INTEGER)',
    )
    yield* sql`
      INSERT INTO session_runs (id, session_id, status, intent_json, created_at, updated_at)
      VALUES (
        ${'run-lost'}, ${'worker'}, ${'active'},
        ${JSON.stringify({ callerId: lost.callerId ?? QUEEN_CALLER_ID })},
        ${lost.lastEntryAt - 1}, ${lost.lastEntryAt - 1}
      )
    `
    yield* sql`UPDATE session_control_states SET active_run_id = ${'run-lost'} WHERE session_id = ${'worker'}`
    yield* sql`
      INSERT INTO session_nodes (id, session_id, timestamp_ms)
      VALUES (${'node-last'}, ${'worker'}, ${lost.lastEntryAt})
    `
    if (lost.queenRunning) {
      yield* sql`
        INSERT INTO session_runs (id, session_id, status, intent_json, created_at, updated_at)
        VALUES (
          ${'run-queen-lost'}, ${'queen'}, ${'active'},
          ${JSON.stringify({ callerId: 'gui:local-user' })}, ${RECENT}, ${RECENT}
        )
      `
      yield* sql`UPDATE session_control_states SET active_run_id = ${'run-queen-lost'} WHERE session_id = ${'queen'}`
    }
  })
}

/**
 * The Host stopped while a Worker ran (the app quit or crashed). Its Run was marked lost and
 * nothing told the parent, which kept waiting on a Worker that looked busy (ADR 0030, amended
 * 2026-12-14; six such Worker Runs in the maintainer's Host DB from December 8-9).
 */
describe('a Worker Run the Session Host lost', () => {
  const host = useHiveHostTestContext('openwaggle-hive-worker-host-loss-')

  function recover(name: string, lost: LostRun) {
    const layer = Layer.provideMerge(
      SqliteSessionHostRecoveryRepositoryLive,
      commandHostLayer(path.join(host.temporaryRoot, name)),
    )
    return Effect.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* seedHiveWorker(sql, { state: lost.delegationState })
        yield* seedQueenAuthority(sql, host.temporaryRoot)
        yield* sql.unsafe('ALTER TABLE sessions ADD COLUMN pi_session_file TEXT')
        yield* sql`
          UPDATE session_runs SET intent_json = ${JSON.stringify({ callerId: 'gui:local-user' })}
          WHERE id = ${'run-queen'}
        `
        yield* seedLostRun(sql, lost)
        const recovery = yield* (yield* SessionHostRecoveryRepository).recoverAfterHostLoss(
          RESTARTED_AT,
        )
        const delegation = yield* sql<{ readonly state: string; readonly cause: string | null }>`
          SELECT state, ${sql.literal(attentionCauseSql('delegation_contracts'))} AS cause
          FROM delegation_contracts WHERE id = ${'delegation-worker'}
        `
        const updates = yield* sql<{
          readonly state: string
          readonly kind: string
          readonly may_wake: number
        }>`
          SELECT state, kind, may_wake FROM session_orchestration_updates
          WHERE source_run_id = ${'run-lost'}
        `
        return {
          wakeParents: recovery.lostWorkerWakeParentIds ?? [],
          delegation: delegation[0],
          updates,
          candidate: yield* selectHiveParentWakeCandidate(sql, { parentSessionId: 'queen' }),
        }
      }).pipe(Effect.provide(layer)),
    )
  }

  it('tells the idle parent and wakes it when the Run was cut off recently', async () => {
    const result = await recover('recent.sqlite', {
      delegationState: 'working',
      lastEntryAt: RECENT,
    })

    expect(result.delegation).toEqual({ state: 'needs_attention', cause: 'run_lost' })
    expect(result.updates).toEqual([{ state: 'needs_attention', kind: 'run_lost', may_wake: 1 }])
    expect(result.wakeParents).toEqual(['queen'])
    expect(result.candidate).toMatchObject({ parentSessionId: 'queen' })
  })

  it('records the update without a wake when the Run was cut off long ago', async () => {
    const result = await recover('old.sqlite', {
      delegationState: 'working',
      lastEntryAt: LONG_AGO,
    })

    expect(result.delegation).toEqual({ state: 'needs_attention', cause: 'run_lost' })
    expect(result.updates).toEqual([{ state: 'needs_attention', kind: 'run_lost', may_wake: 0 }])
    expect(result.wakeParents).toEqual([])
    expect(result.candidate).toBeUndefined()
  })

  it('never wakes a parent whose own Run the Host lost too', async () => {
    const result = await recover('queen-running.sqlite', {
      delegationState: 'working',
      lastEntryAt: RECENT,
      queenRunning: true,
    })

    expect(result.updates).toEqual([{ state: 'needs_attention', kind: 'run_lost', may_wake: 1 }])
    expect(result.candidate).toBeUndefined()
  })

  it('keeps an unreviewed result reviewable when the lost Run was new work from the parent', async () => {
    const result = await recover('unreviewed.sqlite', {
      delegationState: 'ready_for_review',
      lastEntryAt: RECENT,
    })

    expect(result.delegation).toEqual({ state: 'ready_for_review', cause: null })
    expect(result.updates).toEqual([{ state: 'ready_for_review', kind: 'run_lost', may_wake: 1 }])
    expect(result.wakeParents).toEqual(['queen'])
  })

  it('records nothing for a lost Run the person started on an unreviewed result', async () => {
    const result = await recover('person.sqlite', {
      delegationState: 'ready_for_review',
      lastEntryAt: RECENT,
      callerId: 'gui:local-user',
    })

    expect(result.updates).toEqual([])
    expect(result.wakeParents).toEqual([])
  })
})
