import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { SessionId } from '@shared/types/brand'
import { SESSION_CONTROL_CONTRACT_VERSION } from '@shared/types/session-control'
import * as SqlClient from 'effect/sql/SqlClient'
import * as Effect from 'effect/Effect'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { queueSessionFollowUp } from '../../application/session-control-service'
import type { SessionControlRunIntent } from '../../domain/session-control/message-aggregate'
import { reopenAcceptedDelegationForParentRun } from '../sqlite-delegation-attention'
import { loadWorkerDelegation } from '../sqlite-worker-delegation-row'
import {
  makeSessionControlRunLifecycleTestLayer,
  prepareWorkerDelegation,
} from './sqlite-session-control-run-lifecycle-test-layer'

const QUEEN_AGENT = 'session-agent:queen:run-queen'

function intent(fields: Partial<SessionControlRunIntent>) {
  return {
    text: 'Check one more thing.',
    attachmentIds: [],
    callerId: QUEEN_AGENT,
    acceptedAt: 1000,
    idempotencyKey: 'key',
    ...fields,
  } satisfies SessionControlRunIntent
}

/** Which Run starts reopen an accepted Delegation (`sqlite-delegation-attention.ts`). */
describe('reopenAcceptedDelegationForParentRun', () => {
  let temporaryRoot = ''

  beforeEach(async () => {
    temporaryRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-parent-work-'))
  })

  afterEach(async () => {
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  function reopen(file: string, runIntent: SessionControlRunIntent, state = 'accepted') {
    const layer = makeSessionControlRunLifecycleTestLayer(path.join(temporaryRoot, file))
    return Effect.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* prepareWorkerDelegation(sql)
        yield* sql`UPDATE delegation_contracts SET state = ${state}`
        const reopened = yield* reopenAcceptedDelegationForParentRun(sql, {
          workerSessionId: 'worker',
          runId: 'run-next',
          intent: runIntent,
          now: 3000,
        })
        const [contract] = yield* sql<{ readonly state: string }>`
          SELECT state FROM delegation_contracts WHERE id = ${'delegation-worker'}
        `
        const transitions = yield* sql<{ readonly actor_session_id: string }>`
          SELECT actor_session_id FROM delegation_state_transitions
        `
        return { reopened, state: contract?.state, transitions }
      }).pipe(Effect.provide(layer)),
    )
  }

  it('reopens it for a Run the parent agent started', async () => {
    const result = await reopen('parent.sqlite', intent({}))
    expect(result.reopened).toEqual({
      delegationId: 'delegation-worker',
      parentSessionId: 'queen',
      workerSessionId: 'worker',
      state: 'working',
    })
    expect(result.state).toBe('working')
    expect(result.transitions).toEqual([{ actor_session_id: 'queen' }])
  })

  it('reopens it for a Follow-up the parent wrote and the person sent as themselves', async () => {
    const result = await reopen(
      'adopted.sqlite',
      intent({ callerId: 'gui:local-user', authorCallerId: QUEEN_AGENT }),
    )
    expect(result.state).toBe('working')
  })

  it.each([
    ['the person', 'person', intent({ callerId: 'gui:local-user' })],
    ['another Session’s agent', 'peer', intent({ callerId: 'session-agent:peer:run-peer' })],
    ['a Hive wake for the Worker’s own Workers', 'wake', intent({ hiveWake: true })],
    [
      'a Host-authored Visualization check fix',
      'visualization-check',
      intent({
        visualizationCheck: { round: 1, sources: [{ sourcePath: '/tmp/chart.html' }] },
      }),
    ],
  ])('leaves it accepted for a Run %s started', async (_label, file, runIntent) => {
    const result = await reopen(`${file}.sqlite`, runIntent)
    expect(result.reopened).toBeUndefined()
    expect(result.state).toBe('accepted')
    expect(result.transitions).toEqual([])
  })

  it.each(['cancelled', 'ready_for_review', 'working'])(
    'changes nothing on a %s Delegation',
    async (state) => {
      const result = await reopen(`${state}.sqlite`, intent({}), state)
      expect(result.reopened).toBeUndefined()
      expect(result.state).toBe(state)
    },
  )

  it('keeps worker_request needs_attention and non-parent classification for visualizationCheck fix Runs', async () => {
    const layer = makeSessionControlRunLifecycleTestLayer(
      path.join(temporaryRoot, 'visualization-check-worker.sqlite'),
    )
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* prepareWorkerDelegation(sql)
        yield* sql`UPDATE sessions SET project_path = ${'/project'} WHERE id IN ('queen', 'worker')`
        yield* sql`
          INSERT INTO session_execution_profiles (
            session_id, profile_json, authority_origin_caller_id,
            authorization_ceiling, created_at, updated_at
          ) VALUES
            (${'queen'}, ${'{"modelId":"provider/model","thinkingLevel":"medium"}'},
              ${'local-user'}, ${'ask-for-approval'}, ${1000}, ${1000}),
            (${'worker'}, ${'{"modelId":"provider/model","thinkingLevel":"medium"}'},
              ${'local-user'}, ${'ask-for-approval'}, ${1000}, ${1000})
        `
        yield* sql`
          UPDATE delegation_contracts
          SET state = ${'needs_attention'}, attention_cause = ${'worker_request'}
          WHERE id = ${'delegation-worker'}
        `
        yield* sql`
          INSERT INTO delegation_state_transitions (
            delegation_id, from_state, to_state, reason, actor_session_id, authored_by, created_at
          ) VALUES (
            ${'delegation-worker'}, ${'working'}, ${'needs_attention'}, ${'Need approval.'},
            ${'worker'}, ${'session-agent:worker:run-prev'}, ${500}
          )
        `
        const followUp = yield* queueSessionFollowUp({
          callerId: QUEEN_AGENT,
          visualizationCheck: { round: 1, sources: [{ sourcePath: '/tmp/chart.html' }] },
          request: {
            contractVersion: SESSION_CONTROL_CONTRACT_VERSION,
            requestId: 'visualization-check:run-prev',
            idempotencyKey: 'visualization-check:run-prev',
            command: {
              operation: 'follow-up',
              sessionId: 'worker',
              input: { text: 'Visualization check failed: /tmp/chart.html', attachmentIds: [] },
            },
          },
        })
        const [contract] = yield* sql<{
          readonly state: string
          readonly attention_cause: string | null
        }>`
          SELECT state, attention_cause FROM delegation_contracts WHERE id = ${'delegation-worker'}
        `
        const row = yield* loadWorkerDelegation(sql, SessionId('worker'), 'run-next')
        return { effect: followUp.outcome.effect, contract, row }
      }).pipe(Effect.provide(layer)),
    )

    expect(result.effect).toBe('started-run')
    expect(result.contract).toEqual({ state: 'needs_attention', attention_cause: 'worker_request' })
    expect(result.row?.parent_sent_run).toBe(0)
    expect(result.row?.explicit_needs_attention).toBe(1)
  })
})
