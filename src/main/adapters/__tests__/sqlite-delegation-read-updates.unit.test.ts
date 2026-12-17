import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import * as SqlClient from 'effect/sql/SqlClient'
import * as Effect from 'effect/Effect'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  executeSessionQuery as executeQuery,
  makeSessionQueryRuntime as makeRuntime,
} from './sqlite-session-query-test-layer'

describe('SQLite Delegation read of orchestration updates', () => {
  let temporaryRoot = ''
  const runtimes: ReturnType<typeof makeRuntime>[] = []

  beforeEach(async () => {
    temporaryRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-delegation-updates-'))
  })

  afterEach(async () => {
    await Promise.all(runtimes.splice(0).map((runtime) => runtime.dispose()))
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  // The Queen could not see an end-of-turn reply or a failure again once it left her context
  // (ADR 0030, amended 2026-12-14): every update the Worker sent is now part of the read.
  it('reads every update the Worker sent its parent, oldest first', async () => {
    const runtime = makeRuntime(path.join(temporaryRoot, 'delegation-updates.sqlite'))
    runtimes.push(runtime)
    await runtime.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* sql`
          INSERT INTO session_orchestration_updates (
            id, parent_session_id, worker_session_id, delegation_id, source_run_id, state, kind,
            submission_revision, summary, status, delivered_run_id, delivered_item_id,
            delivered_at, created_at
          ) VALUES
            (${'update-submission'}, ${'queen'}, ${'worker'}, ${'delegation-worker'},
              ${'run-worker'}, ${'ready_for_review'}, ${'submission'}, ${1}, ${'Tests pass.'},
              ${'delivered'}, ${'run-worker'}, ${'item-1'}, ${30}, ${20}),
            (${'update-reply'}, ${'queen'}, ${'worker'}, ${'delegation-worker'},
              ${'run-worker'}, ${'ready_for_review'}, ${'reply'}, ${null}, ${'Done, submitted.'},
              ${'pending'}, ${null}, ${null}, ${null}, ${21})
        `
      }),
    )
    const read = await executeQuery(runtime, {
      operation: 'delegations-read',
      delegationId: 'delegation-worker',
    })

    expect(read.outcome).toMatchObject({
      operation: 'delegations-read',
      updates: [
        {
          updateId: 'update-submission',
          kind: 'submission',
          state: 'ready_for_review',
          sourceRunId: 'run-worker',
          submissionRevision: 1,
          summary: 'Tests pass.',
          delivered: true,
          createdAt: 20,
        },
        {
          updateId: 'update-reply',
          kind: 'reply',
          state: 'ready_for_review',
          sourceRunId: 'run-worker',
          summary: 'Done, submitted.',
          delivered: false,
          createdAt: 21,
        },
      ],
    })
  })
})
