import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import * as SqlClient from 'effect/sql/SqlClient'
import { RunId, SessionId } from '@shared/types/brand'
import * as Effect from 'effect/Effect'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { SessionControlRunLifecycleRepository } from '../../ports/session-control-run-lifecycle-repository'
import {
  makeSessionControlRunLifecycleTestLayer,
  prepareWorkerDelegation,
  startWorkerRun,
} from './sqlite-session-control-run-lifecycle-test-layer'

interface UpdateRow {
  readonly id: string
  readonly state: string
  readonly summary: string
  readonly status: string
  readonly delivered_run_id: string | null
  readonly delivered_item_id: string | null
  readonly delivered_at: number | null
  readonly created_at: number
}

describe('SQLite Worker settlement after an explicit submission', () => {
  let temporaryRoot = ''

  beforeEach(async () => {
    temporaryRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-worker-rearm-'))
  })

  afterEach(async () => {
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  it('keeps the read submission and adds the reply when the same Run submitted, was asked to revise, then replied', async () => {
    const layer = makeSessionControlRunLifecycleTestLayer(
      path.join(temporaryRoot, 'worker-rearm.sqlite'),
    )
    const rows = await Effect.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* prepareWorkerDelegation(sql)
        yield* startWorkerRun
        const lifecycle = yield* SessionControlRunLifecycleRepository
        yield* lifecycle.activate({ sessionId: SessionId('worker'), runId: RunId('run-next') })
        // The Worker submitted through the Hive tool during this Run, the parent read the update,
        // and asked for a revision while the Run still worked.
        yield* sql`INSERT INTO session_runs (id, session_id, status, intent_json, created_at, updated_at)
          VALUES (${'run-queen'}, ${'queen'}, ${'completed'}, ${'{"callerId":"local-user"}'}, ${900}, ${900})`
        yield* sql`
          INSERT INTO session_orchestration_updates (
            id, parent_session_id, worker_session_id, delegation_id, source_run_id, state, summary,
            status, delivered_run_id, delivered_item_id, delivered_at, created_at
          ) VALUES (
            ${'orchestration:delegation-worker:run-next:submission-1'}, ${'queen'}, ${'worker'},
            ${'delegation-worker'}, ${'run-next'}, ${'ready_for_review'}, ${'First draft.'},
            ${'delivered'}, ${'run-queen'}, ${'item-1'}, ${1100}, ${1050}
          )
        `
        yield* sql`
          UPDATE delegation_contracts SET state = ${'revision_requested'}
          WHERE id = ${'delegation-worker'}
        `
        yield* lifecycle.settle({
          sessionId: SessionId('worker'),
          runId: RunId('run-next'),
          nextRunId: RunId('run-after'),
          terminalStatus: 'completed',
          finalResponse: 'Revised draft with the requested sections.',
        })
        return yield* sql<UpdateRow>`
          SELECT id, state, summary, status, delivered_run_id, delivered_item_id, delivered_at,
            created_at
          FROM session_orchestration_updates WHERE delegation_id = ${'delegation-worker'}
          ORDER BY created_at, rowid
        `
      }).pipe(Effect.provide(layer)),
    )

    // Every update is its own entry (ADR 0030, amended 2026-12-14): the read submission stays as
    // it was, and the reply is a new pending update. It used to replace the submission's row.
    expect(rows).toEqual([
      {
        id: 'orchestration:delegation-worker:run-next:submission-1',
        state: 'ready_for_review',
        summary: 'First draft.',
        status: 'delivered',
        delivered_run_id: 'run-queen',
        delivered_item_id: 'item-1',
        delivered_at: 1100,
        created_at: 1050,
      },
      {
        id: 'orchestration:delegation-worker:run-next:reply',
        state: 'ready_for_review',
        summary: 'Revised draft with the requested sections.',
        status: 'pending',
        delivered_run_id: null,
        delivered_item_id: null,
        delivered_at: null,
        created_at: expect.any(Number),
      },
    ])
    expect(rows[1]?.created_at).toBeGreaterThan(1050)
  })

  // A Worker that submits and then ends its turn with a short reply: both reach the parent, the
  // submission first, and the reply is not captured over the result the Worker submitted
  // (ADR 0030, amended 2026-12-14). One slot per Run and state used to keep only the reply.
  it('adds the end-of-turn reply after a submission the same Run made', async () => {
    const layer = makeSessionControlRunLifecycleTestLayer(
      path.join(temporaryRoot, 'worker-submit-reply.sqlite'),
    )
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* prepareWorkerDelegation(sql)
        yield* startWorkerRun
        const lifecycle = yield* SessionControlRunLifecycleRepository
        yield* lifecycle.activate({ sessionId: SessionId('worker'), runId: RunId('run-next') })
        yield* sql`
          INSERT INTO delegation_submissions (
            delegation_id, revision, specification_revision, summary, submitted_by, provenance,
            created_at
          ) VALUES (
            ${'delegation-worker'}, ${1}, ${1}, ${'Migration validated; evidence attached.'},
            ${'session-agent:worker:run-next'}, ${'agent-submitted'}, ${1050}
          )
        `
        yield* sql`
          UPDATE delegation_contracts SET state = ${'ready_for_review'}
          WHERE id = ${'delegation-worker'}
        `
        yield* sql`
          INSERT INTO session_orchestration_updates (
            id, parent_session_id, worker_session_id, delegation_id, source_run_id, state, kind,
            submission_revision, summary, status, created_at
          ) VALUES (
            ${'orchestration:delegation-worker:run-next:submission-1'}, ${'queen'}, ${'worker'},
            ${'delegation-worker'}, ${'run-next'}, ${'ready_for_review'}, ${'submission'}, ${1},
            ${'Migration validated; evidence attached.'}, ${'pending'}, ${1050}
          )
        `
        const settlement = yield* lifecycle.settle({
          sessionId: SessionId('worker'),
          runId: RunId('run-next'),
          nextRunId: RunId('run-after'),
          terminalStatus: 'completed',
          finalResponse: 'Done, submitted.',
        })
        const updates = yield* sql<{ readonly kind: string; readonly summary: string }>`
          SELECT kind, summary FROM session_orchestration_updates
          WHERE delegation_id = ${'delegation-worker'} AND status = ${'pending'}
          ORDER BY created_at, rowid
        `
        const submissions = yield* sql<{ readonly revision: number }>`
          SELECT revision FROM delegation_submissions WHERE delegation_id = ${'delegation-worker'}
        `
        return { settlement, updates, submissions }
      }).pipe(Effect.provide(layer)),
    )

    expect(result.updates).toEqual([
      { kind: 'submission', summary: 'Migration validated; evidence attached.' },
      { kind: 'reply', summary: 'Done, submitted.' },
    ])
    expect(result.submissions).toEqual([{ revision: 1 }])
    expect(result.settlement).toMatchObject({
      accepted: true,
      orchestrationUpdate: { state: 'ready_for_review' },
    })
    expect(result.settlement).not.toHaveProperty('parentRunUnsignalled')
  })
})
