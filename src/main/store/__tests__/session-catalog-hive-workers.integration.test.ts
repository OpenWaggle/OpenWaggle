import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import * as SqlClient from 'effect/sql/SqlClient'
import type { SessionId } from '@shared/types/brand'
import type { DelegationState } from '@shared/types/session-collaboration'
import * as Effect from 'effect/Effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createSession } from '../session-details'
import { listSessionCatalogPage, listSessionsByIds } from '../sessions/session-catalog'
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
  state.userDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ow-catalog-workers-'))
  const { resetAppRuntimeForTests } = await import('../../runtime')
  await resetAppRuntimeForTests()
})

afterEach(async () => {
  const directory = state.userDataDir
  const { resetAppRuntimeForTests } = await import('../../runtime')
  await resetAppRuntimeForTests()
  await fs.rm(directory, { recursive: true, force: true })
})

function run<A>(effect: (sql: SqlClient.SqlClient) => Effect.Effect<A, unknown>) {
  return runStoreEffect(
    Effect.gen(function* () {
      return yield* effect(yield* SqlClient.SqlClient)
    }),
  )
}

/** A Spawn-lineage Worker of `parent` in the Hive under `root`, with its Delegation. */
async function spawnWorker(input: {
  readonly name: string
  readonly parent: SessionId
  readonly root: SessionId
  readonly depth: number
  readonly state: DelegationState
  readonly archived?: boolean
}) {
  const worker = await createSession({ projectPath: '/repo/hive', piSessionId: `pi-${input.name}` })
  await run(
    (sql) => sql`
      INSERT INTO session_runs (id, session_id, status, created_at, updated_at)
      VALUES (${`run-of-${input.name}-parent`}, ${input.parent}, ${'completed'}, ${1}, ${1})
      ON CONFLICT (id) DO NOTHING
    `,
  )
  await run(
    (sql) => sql`
      INSERT INTO session_spawn_lineage (
        child_session_id, parent_session_id, parent_run_id, hive_root_session_id, depth, created_at
      ) VALUES (
        ${worker.id}, ${input.parent}, ${`run-of-${input.name}-parent`}, ${input.root},
        ${input.depth}, ${1}
      )
    `,
  )
  await run(
    (sql) => sql`
      INSERT INTO delegation_contracts (
        id, parent_session_id, child_session_id, state, current_specification_revision,
        created_at, updated_at
      ) VALUES (
        ${`delegation-${input.name}`}, ${input.parent}, ${worker.id}, ${input.state}, ${1},
        ${1}, ${1}
      )
    `,
  )
  if (input.archived) {
    await run((sql) => sql`UPDATE sessions SET archived = 1 WHERE id = ${worker.id}`)
  }
  return worker.id
}

async function hive() {
  const queen = await createSession({ projectPath: '/repo/hive', piSessionId: 'pi-queen' })
  const solo = await createSession({ projectPath: '/repo/solo', piSessionId: 'pi-solo' })
  // Its parent has no Run and nothing queued, so no agent will pick it up: the person must.
  const stuck = await spawnWorker({
    name: 'stuck',
    parent: queen.id,
    root: queen.id,
    depth: 1,
    state: 'needs_attention',
  })
  const review = await spawnWorker({
    name: 'review',
    parent: queen.id,
    root: queen.id,
    depth: 1,
    state: 'ready_for_review',
  })
  const asking = await spawnWorker({
    name: 'asking',
    parent: queen.id,
    root: queen.id,
    depth: 1,
    state: 'working',
  })
  // Waits for its own parent, not the Queen, so her line does not count it.
  const nested = await spawnWorker({
    name: 'nested',
    parent: review,
    root: queen.id,
    depth: 2,
    state: 'ready_for_review',
  })
  await spawnWorker({
    name: 'archived',
    parent: queen.id,
    root: queen.id,
    depth: 1,
    state: 'needs_attention',
    archived: true,
  })
  return { queen: queen.id, solo: solo.id, stuck, review, asking, nested }
}

describe('Sidebar Session catalog without Workers (ADR 0051, amended 2026-12-22)', () => {
  it('pages Queens and independent Sessions only, so the Workers never need a second page', async () => {
    const { queen, solo } = await hive()
    const legacyWorker = await createSession({ projectPath: '/repo/hive', piSessionId: 'pi-old' })
    await run(
      (sql) => sql`
        INSERT INTO session_lineage (
          session_id, parent_session_id, delegation_state, created_at, updated_at
        ) VALUES (${legacyWorker.id}, ${queen}, ${'accepted'}, ${1}, ${1})
      `,
    )

    const page = await listSessionCatalogPage(false, 2)

    expect(page.sessions.map((session) => session.id).sort()).toEqual([queen, solo].sort())
    expect(page.nextCursor).toBeUndefined()
  })

  it('gives a Queen the Workers her line reports, decided by the Host with its parked requests', async () => {
    const { queen, solo, stuck, review, asking } = await hive()

    const page = await listSessionCatalogPage(false, 50, undefined, new Map([[asking, 'approval']]))
    const byId = new Map(page.sessions.map((session) => [session.id, session]))

    expect(byId.get(queen)?.lineage?.workerAttention).toEqual({
      needYouSessionIds: expect.arrayContaining([stuck, asking]),
      waitingSessionIds: [review],
    })
    expect(byId.get(queen)?.lineage?.workerAttention?.needYouSessionIds).toHaveLength(2)
    expect(byId.get(solo)?.lineage?.workerAttention).toBeUndefined()
  })

  it('refreshes a Queen by id with her Workers only when the read is for the sidebar', async () => {
    const { queen, stuck, review } = await hive()

    const [forSidebar] = await listSessionsByIds([queen], new Map())
    const [forOtherReader] = await listSessionsByIds([queen])

    expect(forSidebar?.lineage?.workerAttention).toEqual({
      needYouSessionIds: [stuck],
      waitingSessionIds: [review],
    })
    expect(forOtherReader?.lineage?.workerAttention).toBeUndefined()
  })
})
