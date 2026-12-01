import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import * as SqlClient from 'effect/sql/SqlClient'
import * as SqliteClient from '../../services/sqlite-client'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { SQLITE_PREPARE_CACHE_SIZE } from '../../services/database-constants'
import { clearImplicitProjectDefaultModels } from '../sqlite-project-default-model-clean-slate'

let tmpRoot = ''

function databaseLayer() {
  const sqlite = SqliteClient.layer({
    filename: path.join(tmpRoot, 'app.db'),
    prepareCacheSize: SQLITE_PREPARE_CACHE_SIZE,
  })
  const schema = Layer.effectDiscard(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      yield* sql.unsafe(`CREATE TABLE IF NOT EXISTS settings_store (
        key TEXT PRIMARY KEY, value_json TEXT NOT NULL, updated_at INTEGER NOT NULL
      )`)
    }).pipe(Effect.provide(sqlite)),
  )
  return Layer.merge(sqlite, schema)
}

function writeSetting(key: string, value: unknown) {
  return SqlClient.SqlClient.pipe(
    Effect.flatMap(
      (sql) => sql`
        INSERT INTO settings_store (key, value_json, updated_at)
        VALUES (${key}, ${JSON.stringify(value)}, ${1})
        ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json
      `,
    ),
  )
}

function storedSetting(key: string) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const rows = yield* sql<{ readonly value_json: string }>`
      SELECT value_json FROM settings_store WHERE key = ${key}
    `
    const row = rows[0]
    return row ? JSON.parse(row.value_json) : undefined
  })
}

function run<A>(effect: Effect.Effect<A, unknown, SqlClient.SqlClient>) {
  return Effect.runPromise(effect.pipe(Effect.provide(databaseLayer())))
}

beforeEach(async () => {
  tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-default-model-slate-'))
})

afterEach(async () => {
  await fs.rm(tmpRoot, { recursive: true, force: true })
})

describe('the clean-slate upgrade of project default models (ADR 0074)', () => {
  it('drops every remembered per-project pick and keeps the app-wide model', async () => {
    await run(
      Effect.gen(function* () {
        yield* writeSetting('selectedModel', 'openai/app-wide')
        yield* writeSetting('selectedModelsByProject', {
          '/projects/a': 'openai/last-pick',
          '/projects/b': '',
        })
        yield* clearImplicitProjectDefaultModels
      }),
    )

    expect(await run(storedSetting('selectedModelsByProject'))).toEqual({})
    expect(await run(storedSetting('selectedModel'))).toBe('openai/app-wide')
  })

  it('runs once, so a default set deliberately after the upgrade survives later starts', async () => {
    await run(
      Effect.gen(function* () {
        yield* writeSetting('selectedModelsByProject', { '/projects/a': 'openai/last-pick' })
        yield* clearImplicitProjectDefaultModels
        yield* writeSetting('selectedModelsByProject', { '/projects/a': 'anthropic/chosen' })
        yield* clearImplicitProjectDefaultModels
      }),
    )

    expect(await run(storedSetting('selectedModelsByProject'))).toEqual({
      '/projects/a': 'anthropic/chosen',
    })
  })
})
