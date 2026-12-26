import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { ChangeRequestTarget } from '@shared/types/change-request-driver'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as SqlClient from 'effect/sql/SqlClient'
import { afterEach, beforeEach } from 'vitest'
import { SqliteChangeRequestReviewDraftRepositoryLive } from '../../adapters/sqlite-change-request-review-draft-repository'
import type { ChangeRequestReviewDraftRepository } from '../../ports/change-request-review-draft-repository'
import { SQLITE_PREPARE_CACHE_SIZE } from '../../services/database-constants'
import { runMigrations } from '../../services/database-migration-runner'
import { APP_MIGRATIONS } from '../../services/database-migrations'
import * as SqliteClient from '../../services/sqlite-client'

/** Pull request 7 of O/R on github.com; its key is lower-cased, as GitHub's paths are. */
export const TARGET: ChangeRequestTarget = {
  repository: { provider: 'github', host: 'github.com', owner: 'O', repository: 'R' },
  number: 7,
}
export const TARGET_KEY = 'github:github.com/o/r#7'
export const HEAD_A = 'a'.repeat(40)
export const HEAD_B = 'b'.repeat(40)

const state = { root: '' }

/** A temporary database file per test, removed after it. */
export function useDraftDatabase() {
  beforeEach(async () => {
    state.root = await fs.mkdtemp(path.join(os.tmpdir(), 'ow-review-drafts-'))
  })
  afterEach(async () => {
    await fs.rm(state.root, { recursive: true, force: true })
  })
}

/**
 * Opens the database, migrates it, runs `effect` and closes it again, as a Host that starts, does
 * one thing and stops would.
 */
export function withDraftDatabase<A>(
  effect: Effect.Effect<A, unknown, ChangeRequestReviewDraftRepository | SqlClient.SqlClient>,
) {
  const sqlite = SqliteClient.layer({
    filename: path.join(state.root, 'drafts.sqlite'),
    prepareCacheSize: SQLITE_PREPARE_CACHE_SIZE,
  })
  const layer = SqliteChangeRequestReviewDraftRepositoryLive.pipe(Layer.provideMerge(sqlite))
  return Effect.runPromise(
    Effect.gen(function* () {
      yield* runMigrations(APP_MIGRATIONS)
      const sql = yield* SqlClient.SqlClient
      yield* sql.unsafe('PRAGMA foreign_keys = ON')
      return yield* effect
    }).pipe(Effect.provide(layer), Effect.orDie),
  )
}

/** The comment rows the database holds for the target, whatever the draft says. */
export const storedCommentCount = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  const [row] = yield* sql<{ readonly count: number }>`
    SELECT COUNT(*) AS count FROM change_request_review_draft_comments
    WHERE request_key = ${TARGET_KEY}
  `
  return row?.count ?? 0
})

/** The drafts the database holds, for any request. */
export const storedDraftCount = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  const [row] = yield* sql<{ readonly count: number }>`
    SELECT COUNT(*) AS count FROM change_request_review_drafts
  `
  return row?.count ?? 0
})
