import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import * as SqlClient from 'effect/sql/SqlClient'
import { SESSION_CONTROL_CONTRACT_VERSION } from '@shared/types/session-control'
import * as Effect from 'effect/Effect'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { SessionLifecycleRepository } from '../../ports/session-lifecycle-repository'
import { SessionReportRepository } from '../../ports/session-report-repository'
import { OPEN_HELP_REQUEST_NOTE } from '../sqlite-report-open-help-requests'
import {
  makeSessionLifecycleTestLayer,
  spawnLifecycleInput,
} from './sqlite-session-lifecycle-test-support'

function reportToWorker(key: string) {
  return {
    callerId: 'local-user',
    request: {
      contractVersion: SESSION_CONTROL_CONTRACT_VERSION,
      requestId: `request-${key}`,
      idempotencyKey: key,
      command: {
        operation: 'report' as const,
        sessionId: 'session-parent',
        target: { type: 'session' as const, sessionId: 'session-worker' },
        input: { text: 'Use the existing retry helper.', requestReply: false },
      },
    },
    reportId: `report-${key}`,
    correlationId: `correlation-${key}`,
    now: 3000,
  }
}

// ADR 0059, amended 2026-12-14: a report never answers a Worker's request for help.
describe('a report to a Worker that asked its source for help', () => {
  let root: string

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-report-help-'))
  })

  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true })
  })

  it('is delivered, leaves the request open and says how to answer it', async () => {
    const layer = makeSessionLifecycleTestLayer(path.join(root, 'report.db'))
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const lifecycle = yield* SessionLifecycleRepository
        const reports = yield* SessionReportRepository
        const sql = yield* SqlClient.SqlClient
        yield* lifecycle.execute(spawnLifecycleInput())
        const working = yield* reports.execute(reportToWorker('while-working'))
        yield* sql`
          UPDATE delegation_contracts
          SET state = ${'needs_attention'}, attention_cause = ${'worker_request'}
          WHERE child_session_id = ${'session-worker'}
        `
        const [contract] = yield* sql<{ readonly id: string }>`
          SELECT id FROM delegation_contracts WHERE child_session_id = ${'session-worker'}
        `
        const asked = yield* reports.execute(reportToWorker('after-request'))
        const replayed = yield* reports.execute(reportToWorker('after-request'))
        const [state] = yield* sql<{ readonly state: string }>`
          SELECT state FROM delegation_contracts WHERE child_session_id = ${'session-worker'}
        `
        return { working, asked, replayed, delegationId: contract?.id, state: state?.state }
      }).pipe(Effect.provide(layer)),
    )

    expect(result.working.outcome).not.toHaveProperty('note')
    expect(result.asked.outcome).toMatchObject({
      effect: 'accepted-report',
      targetSessionIds: ['session-worker'],
      openHelpRequests: [{ sessionId: 'session-worker', delegationId: result.delegationId }],
      note: OPEN_HELP_REQUEST_NOTE,
    })
    expect(result.replayed).toMatchObject({ replayed: true, outcome: result.asked.outcome })
    expect(result.state).toBe('needs_attention')
  })
})
