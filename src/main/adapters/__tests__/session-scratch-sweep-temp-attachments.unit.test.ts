import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import * as SqlClient from 'effect/sql/SqlClient'
import * as Effect from 'effect/Effect'
import * as Fiber from 'effect/Fiber'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { SQLITE_PREPARE_CACHE_SIZE } from '../../services/database-constants'
import * as SqliteClient from '../../services/sqlite-client'

const userData = vi.hoisted(() => ({ path: '' }))
vi.mock('../../desktop-shell/app-paths', () => ({
  appPaths: { userData: () => userData.path },
}))
// The other sweeps read this machine's real scratch root; this test is about the attachments.
vi.mock('../../utils/session-scratch-sweep', () => ({
  sweepSessionScratchDirectories: vi.fn(async () => 0),
}))
vi.mock('../../utils/model-download-temp-sweep', () => ({
  sweepOrphanedModelDownloads: vi.fn(async () => ({ removedFiles: 0, removedBytes: 0 })),
}))

import { runSessionScratchSweepBackground } from '../session-scratch-sweep-background'

const TWO_DAYS_S = 2 * 24 * 60 * 60

beforeEach(async () => {
  userData.path = await fs.mkdtemp(path.join(os.tmpdir(), 'ow-temp-attachment-sweep-'))
})

afterEach(async () => {
  await fs.rm(userData.path, { recursive: true, force: true })
})

// The Session Host is the only writer of temp-attachments (ADR 0079), so its start-up sweep is
// the only place a copy nobody sent is removed.
it('removes temporary attachment copies older than a day when the Host starts serving', async () => {
  const temp = path.join(userData.path, 'temp-attachments')
  const stale = path.join(temp, 'resource-00000000-0000-4000-8000-000000000001')
  const fresh = path.join(temp, 'resource-00000000-0000-4000-8000-000000000002')
  await fs.mkdir(stale, { recursive: true })
  await fs.mkdir(fresh, { recursive: true })
  await fs.writeFile(path.join(stale, 'upload.part'), 'stale')
  const twoDaysAgo = Date.now() / 1000 - TWO_DAYS_S
  await fs.utimes(stale, twoDaysAgo, twoDaysAgo)
  const database = SqliteClient.layer({
    filename: path.join(userData.path, 'catalog.sqlite'),
    prepareCacheSize: SQLITE_PREPARE_CACHE_SIZE,
  })

  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* sql.unsafe('CREATE TABLE sessions (id TEXT PRIMARY KEY, archived INTEGER NOT NULL)')
        const sweep = yield* runSessionScratchSweepBackground
        yield* Fiber.join(sweep)
      }),
    ).pipe(Effect.provide(database)),
  )

  await expect(fs.stat(stale)).rejects.toMatchObject({ code: 'ENOENT' })
  expect((await fs.stat(fresh)).isDirectory()).toBe(true)
})
