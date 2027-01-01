import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import * as SqlClient from 'effect/sql/SqlClient'
import * as Effect from 'effect/Effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createSession } from '../session-details'
import { listProjectUse } from '../sessions/project-use'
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

const SINCE = 1_000

function setCreatedAt(sessionId: string, createdAt: number) {
  return runStoreEffect(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      yield* sql`UPDATE sessions SET created_at = ${createdAt} WHERE id = ${sessionId}`
    }),
  )
}

beforeEach(async () => {
  state.userDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ow-project-use-'))
  const { resetAppRuntimeForTests } = await import('../../runtime')
  await resetAppRuntimeForTests()
})

afterEach(async () => {
  const root = state.userDataDir
  const { resetAppRuntimeForTests } = await import('../../runtime')
  await resetAppRuntimeForTests()
  await fs.rm(root, { recursive: true, force: true })
})

describe('Project use', () => {
  it('counts the Sessions started in the window, archived ones included and Workers left out', async () => {
    const queen = await createSession({ projectPath: '/repo/busy', piSessionId: 'pi-queen' })
    const archived = await createSession({ projectPath: '/repo/busy', piSessionId: 'pi-archived' })
    const worker = await createSession({ projectPath: '/repo/busy', piSessionId: 'pi-worker' })
    const old = await createSession({ projectPath: '/repo/old', piSessionId: 'pi-old' })
    const quiet = await createSession({ projectPath: '/repo/quiet', piSessionId: 'pi-quiet' })
    const chat = await createSession({ projectPath: '/repo/chat', piSessionId: 'pi-chat' })
    await setCreatedAt(String(queen.id), 2_000)
    await setCreatedAt(String(archived.id), 3_000)
    await setCreatedAt(String(worker.id), 4_000)
    await setCreatedAt(String(old.id), SINCE - 1)
    await setCreatedAt(String(quiet.id), SINCE)
    await setCreatedAt(String(chat.id), 5_000)
    await runStoreEffect(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* sql`UPDATE sessions SET archived = 1 WHERE id = ${String(archived.id)}`
        // A Chat has no project.
        yield* sql`UPDATE sessions SET project_path = NULL WHERE id = ${String(chat.id)}`
        yield* sql`
          INSERT INTO session_lineage
            (session_id, parent_session_id, delegation_state, created_at, updated_at)
          VALUES (${String(worker.id)}, ${String(queen.id)}, 'working', 4000, 4000)
        `
      }),
    )

    const use = await listProjectUse(SINCE)

    expect([...use].sort((a, b) => a.projectPath.localeCompare(b.projectPath))).toEqual([
      { projectPath: '/repo/busy', sessionCount: 2, lastSessionAt: 3_000 },
      { projectPath: '/repo/quiet', sessionCount: 1, lastSessionAt: SINCE },
    ])
  })
})
