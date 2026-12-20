import { RunId, SessionId } from '@shared/types/brand'
import { SESSION_CONTROL_CONTRACT_VERSION } from '@shared/types/session-control'
import { SESSION_QUERY_CONTRACT_VERSION } from '@shared/types/session-query'
import * as Effect from 'effect/Effect'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { submitSessionMessage } from '../../application/session-control-service'
import { SessionControlRunLifecycleRepository } from '../../ports/session-control-run-lifecycle-repository'
import { decodeSessionExecutionProfile } from '../session-run-execution-profile'
import { readStatus } from '../sqlite-session-query-details'
import {
  closeHiveNextActorHost,
  openHiveNextActorHost,
  readDelegation,
  runWorker,
  WORKER,
  withHost,
} from './sqlite-hive-next-actor.test-support'

const QUEEN_CALLER = 'session-agent:queen:run-queen'
const FAILED_MODEL = 'openrouter/z-ai/glm-5.3'
const NEW_MODEL = 'anthropic/claude-opus-4.6'

function readWorker() {
  return withHost((sql) =>
    Effect.gen(function* () {
      const [profile] = yield* sql<{ readonly profile_json: string }>`
        SELECT profile_json FROM session_execution_profiles WHERE session_id = ${WORKER}
      `
      const runs = yield* sql<{ readonly id: string; readonly status: string }>`
        SELECT id, status FROM session_runs WHERE session_id = ${WORKER} ORDER BY created_at, id
      `
      const statusQuery = {
        contractVersion: SESSION_QUERY_CONTRACT_VERSION,
        requestId: 'query-status',
        query: { operation: 'status' as const, sessionId: WORKER },
      }
      return {
        model: profile ? decodeSessionExecutionProfile(profile.profile_json).modelId : undefined,
        runs: runs.map((row) => `${row.id}:${row.status}`),
        // What `hive status` tells the parent about the Worker's model (#443). `read` takes it
        // from the same profile column (sqlite-session-query-settings.unit.test.ts).
        status: (yield* readStatus(sql, statusQuery)).outcome,
      }
    }),
  )
}

describe('Restarting a Worker whose Run failed on another model', () => {
  beforeEach(async () => {
    await openHiveNextActorHost()
    await withHost(
      (sql) => sql`
        INSERT INTO session_execution_profiles (
          session_id, profile_json, authority_origin_caller_id,
          authorization_ceiling, created_at, updated_at
        ) VALUES (
          ${WORKER}, ${JSON.stringify({ modelId: FAILED_MODEL, thinkingLevel: 'medium' })},
          ${'local-user'}, ${'ask-for-approval'}, ${1000}, ${1000}
        )
      `,
    )
  })
  afterEach(closeHiveNextActorHost)

  // The Worker's provider refused its Run (OpenRouter 402). Its parent could only cancel the
  // Delegation and spawn a new Worker, which lost the first one's transcript.
  it('starts the same Worker again on the new model, keeping its Runs and Delegation', async () => {
    await withHost(() => runWorker(QUEEN_CALLER, 'first-attempt', 'failed'))
    expect(await withHost(readDelegation)).toMatchObject({
      state: 'needs_attention',
      cause: 'run_failed',
    })

    const restart = await withHost(() =>
      Effect.gen(function* () {
        const started = yield* submitSessionMessage({
          callerId: QUEEN_CALLER,
          request: {
            contractVersion: SESSION_CONTROL_CONTRACT_VERSION,
            requestId: 'request-restart',
            idempotencyKey: 'restart-on-new-model',
            command: {
              operation: 'message',
              sessionId: WORKER,
              input: { text: 'Carry on where you stopped.', attachmentIds: [], modelId: NEW_MODEL },
            },
          },
        })
        if (started.outcome.effect !== 'started-run') return { started: started.outcome }
        const lifecycle = yield* SessionControlRunLifecycleRepository
        const activation = yield* lifecycle.activate({
          sessionId: WORKER,
          runId: RunId(started.outcome.runId),
        })
        return { started: started.outcome, activation }
      }),
    )

    expect(restart.started).toMatchObject({
      operation: 'message',
      effect: 'started-run',
      sessionId: WORKER,
    })
    expect(restart).toMatchObject({
      activation: {
        accepted: true,
        attentionCleared: {
          delegationId: 'delegation-worker',
          parentSessionId: SessionId('queen'),
          workerSessionId: WORKER,
          state: 'working',
        },
      },
    })
    const worker = await readWorker()
    expect(worker.model).toBe(NEW_MODEL)
    expect(worker.status).toMatchObject({
      activeRunId: 'run-2',
      model: NEW_MODEL,
      thinkingLevel: 'medium',
    })
    // The failed Run stays in the Worker's history; the new one runs in the same Session.
    expect(worker.runs).toEqual(['run-1:failed', 'run-2:active'])
    expect(await withHost(readDelegation)).toMatchObject({
      state: 'working',
      cause: null,
      transitions: ['working>needs_attention:session-host', 'needs_attention>working:session-host'],
    })
  })
})
