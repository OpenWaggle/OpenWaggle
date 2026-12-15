import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import * as SqlClient from 'effect/sql/SqlClient'
import * as Effect from 'effect/Effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MAX_ATTENTION_REASON_LENGTH } from '../../adapters/sqlite-delegation-attention-reason'
import { createSession } from '../session-details'
import { listSessionsByIds } from '../sessions/session-catalog'
import { runStoreEffect } from '../store-runtime'

const { state, getPathMock } = vi.hoisted(() => ({
  state: { userDataDir: '' },
  getPathMock: vi.fn(() => ''),
}))

getPathMock.mockImplementation(() => state.userDataDir)

vi.mock('electron', () => ({
  app: { getPath: getPathMock },
  safeStorage: {
    isEncryptionAvailable: () => false,
    encryptString: (value: string) => Buffer.from(value, 'utf8'),
    decryptString: (value: Buffer) => value.toString('utf8'),
  },
}))

beforeEach(async () => {
  state.userDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ow-attention-reason-'))
  const { resetAppRuntimeForTests } = await import('../../runtime')
  await resetAppRuntimeForTests()
})

afterEach(async () => {
  const directory = state.userDataDir
  const { resetAppRuntimeForTests } = await import('../../runtime')
  await resetAppRuntimeForTests()
  await fs.rm(directory, { recursive: true, force: true })
})

/** A Worker of a fresh Queen whose Delegation is `delegationState`, after `transitions`. */
async function seedWorker(input: {
  readonly id: string
  readonly delegationState: string
  readonly attentionCause: string | null
  readonly transitions: readonly {
    readonly to: string
    readonly reason: string
    readonly at: number
  }[]
}) {
  const queen = await createSession({ projectPath: '/repo', piSessionId: `pi-queen-${input.id}` })
  const worker = await createSession({ projectPath: '/repo', piSessionId: `pi-${input.id}` })
  await runStoreEffect(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      yield* sql`
        INSERT INTO session_runs (id, session_id, status, created_at, updated_at)
        VALUES (${`run-${input.id}`}, ${queen.id}, ${'completed'}, ${1}, ${1})
      `
      yield* sql`
        INSERT INTO session_spawn_lineage (
          child_session_id, parent_session_id, parent_run_id, hive_root_session_id, depth, created_at
        ) VALUES (${worker.id}, ${queen.id}, ${`run-${input.id}`}, ${queen.id}, ${1}, ${1})
      `
      yield* sql`
        INSERT INTO delegation_contracts (
          id, parent_session_id, child_session_id, state,
          current_specification_revision, created_at, updated_at, attention_cause
        ) VALUES (
          ${`contract-${input.id}`}, ${queen.id}, ${worker.id}, ${input.delegationState},
          ${1}, ${1}, ${1}, ${input.attentionCause}
        )
      `
      for (const transition of input.transitions) {
        yield* sql`
          INSERT INTO delegation_state_transitions (
            delegation_id, from_state, to_state, reason, actor_session_id, authored_by, created_at
          ) VALUES (
            ${`contract-${input.id}`}, ${'working'}, ${transition.to}, ${transition.reason},
            ${worker.id}, ${`session-agent:${worker.id}:run`}, ${transition.at}
          )
        `
      }
    }),
  )
  return worker
}

async function lineageOf(sessionId: Awaited<ReturnType<typeof createSession>>['id']) {
  const [summary] = await listSessionsByIds([sessionId])
  return summary?.lineage
}

describe('the reason a Worker gave when it asked for help (ADR 0059)', () => {
  it('reads the latest reason into needs_attention, on one line', async () => {
    const worker = await seedWorker({
      id: 'asked',
      delegationState: 'needs_attention',
      attentionCause: 'worker_request',
      transitions: [
        { to: 'needs_attention', reason: 'An older question', at: 10 },
        { to: 'working', reason: 'Answered', at: 20 },
        { to: 'needs_attention', reason: '  Reuse the retry helper\n  or add one?  ', at: 30 },
      ],
    })

    expect(await lineageOf(worker.id)).toMatchObject({
      attentionCause: 'worker_request',
      attentionReason: 'Reuse the retry helper or add one?',
    })
  })

  it('cuts a long reason to what the Host sends', async () => {
    const worker = await seedWorker({
      id: 'long',
      delegationState: 'needs_attention',
      attentionCause: 'worker_request',
      transitions: [{ to: 'needs_attention', reason: 'x'.repeat(1000), at: 10 }],
    })

    const reason = (await lineageOf(worker.id))?.attentionReason ?? ''
    expect(reason).toHaveLength(MAX_ATTENTION_REASON_LENGTH)
    expect(reason.endsWith('…')).toBe(true)
  })

  it('carries no reason once the Delegation left needs_attention', async () => {
    const worker = await seedWorker({
      id: 'resumed',
      delegationState: 'working',
      attentionCause: null,
      transitions: [
        { to: 'needs_attention', reason: 'Help me', at: 10 },
        { to: 'working', reason: 'Got it', at: 20 },
      ],
    })

    const lineage = await lineageOf(worker.id)
    expect(lineage?.delegationState).toBe('working')
    expect(lineage).not.toHaveProperty('attentionReason')
  })
})
