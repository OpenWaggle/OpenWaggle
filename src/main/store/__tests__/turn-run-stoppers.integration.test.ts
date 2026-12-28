import lifecycleFs from 'node:fs/promises'
import lifecycleOs from 'node:os'
import lifecyclePath from 'node:path'
import { SessionId } from '@shared/types/brand'
import * as Effect from 'effect/Effect'
import * as SqlClient from 'effect/sql/SqlClient'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createSession } from '../session-details'
import { runStoreEffect } from '../store-runtime'
import {
  listTurnCheckpoints,
  recordTurnCheckpoint,
  setTurnCheckpointAnchor,
} from '../turn-checkpoints'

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
  state.userDataDir = await lifecycleFs.mkdtemp(
    lifecyclePath.join(lifecycleOs.tmpdir(), 'ow-turn-run-stoppers-'),
  )
  const { resetAppRuntimeForTests } = await import('../../runtime')
  await resetAppRuntimeForTests()
})

afterEach(async () => {
  const tmpDir = state.userDataDir
  const { resetAppRuntimeForTests } = await import('../../runtime')
  await resetAppRuntimeForTests()
  await lifecycleFs.rm(tmpDir, { recursive: true, force: true })
})

async function makeSession(suffix: string, title: string) {
  const session = await createSession({
    projectPath: `/tmp/turn-${suffix}`,
    piSessionId: `pi-turn-${suffix}`,
    piSessionFile: `/tmp/pi-turn-${suffix}.jsonl`,
  })
  const sessionId = SessionId(String(session.id))
  await runStoreEffect(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      yield* sql`UPDATE sessions SET title = ${title} WHERE id = ${sessionId}`
    }),
  )
  return sessionId
}

function insertRun(
  sessionId: SessionId,
  runId: string,
  status: string,
  interruptedBy: string | null,
) {
  return runStoreEffect(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      yield* sql`
        INSERT INTO session_runs (
          id, session_id, status, created_at, updated_at, interrupted_by_caller_id
        ) VALUES (${runId}, ${sessionId}, ${status}, ${1}, ${2}, ${interruptedBy})
      `
    }),
  )
}

describe('who stopped a turn', () => {
  // #667: the Host stored who stopped a Run, but the transcript only said it was interrupted.
  it('names the person, the app update, the Queen and another Session on interrupted turns', async () => {
    const queen = await makeSession('queen', 'Triage issues')
    const reviewer = await makeSession('reviewer', 'Review the diff')
    const worker = await makeSession('worker', 'Fix the bug')
    await insertRun(queen, 'run-queen', 'completed', null)
    await insertRun(reviewer, 'run-reviewer', 'completed', null)
    await runStoreEffect(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* sql`
          INSERT INTO session_spawn_lineage (
            child_session_id, parent_session_id, parent_run_id,
            hive_root_session_id, depth, created_at
          ) VALUES (${worker}, ${queen}, ${'run-queen'}, ${queen}, ${1}, ${1})
        `
      }),
    )
    const runs = [
      ['by-you', 'interrupted', 'gui:local-user'],
      ['by-update', 'interrupted', 'local-user:app-update'],
      ['by-restart', 'interrupted', 'local-user:host-restart'],
      ['by-queen', 'interrupted', 'session-agent:' + String(queen) + ':run-queen'],
      ['by-reviewer', 'interrupted', 'session-agent:' + String(reviewer) + ':run-reviewer'],
      ['by-host', 'interrupted', null],
      ['completed', 'completed', null],
    ] as const
    for (const [runId, status, caller] of runs) {
      await insertRun(worker, runId, status, caller)
      await recordTurnCheckpoint({ sessionId: worker, turnId: runId, diff: '', startedAt: 1 })
    }

    const turns = await listTurnCheckpoints(worker)

    expect(Object.fromEntries(turns.map((turn) => [turn.turnId, turn.stoppedBy]))).toEqual({
      'by-you': { kind: 'user' },
      'by-update': { kind: 'app-update' },
      'by-restart': { kind: 'host-restart' },
      'by-queen': { kind: 'queen' },
      'by-reviewer': { kind: 'session', title: 'Review the diff' },
      'by-host': undefined,
      completed: undefined,
    })
  })

  // Review of #670: a Run stopped before it stored a reply is anchored to the previous Run's reply.
  it('labels no earlier turn for a Run stopped before its own reply', async () => {
    const worker = await makeSession('borrowed-anchor', 'Fix the bug')
    await insertRun(worker, 'answered', 'completed', null)
    await insertRun(worker, 'stopped-early', 'interrupted', 'gui:local-user')
    for (const turnId of ['answered', 'stopped-early']) {
      await recordTurnCheckpoint({ sessionId: worker, turnId, diff: '', startedAt: 1 })
      await setTurnCheckpointAnchor(worker, turnId, 'node-answer')
    }

    const turns = await listTurnCheckpoints(worker)

    expect(turns.map((turn) => [turn.turnId, turn.stoppedBy])).toEqual([
      ['answered', undefined],
      ['stopped-early', undefined],
    ])
  })
})
