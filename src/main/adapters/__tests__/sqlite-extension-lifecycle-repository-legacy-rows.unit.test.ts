import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import * as SqlClient from 'effect/sql/SqlClient'
import * as SqliteClient from '../../services/sqlite-client'
import { OPENWAGGLE_EXTENSION } from '@shared/constants/extensions'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ExtensionLifecycleRepository } from '../../ports/extension-lifecycle-repository'
import { SQLITE_PREPARE_CACHE_SIZE } from '../../services/database-constants'
import { runMigrations } from '../../services/database-migration-runner'
import { CURRENT_EXTENSION_SCHEMA_STATEMENTS } from '../../services/database-schema'
import { EXTENSION_LIFECYCLE_NO_TRUST_MIGRATION } from '../../services/extension-lifecycle-no-trust-migration'
import { SqliteExtensionLifecycleRepositoryLive } from '../sqlite-extension-lifecycle-repository'

let tmpRoot = ''

function makeTestLayer(databasePath: string) {
  const sqliteLayer = SqliteClient.layer({
    filename: databasePath,
    prepareCacheSize: SQLITE_PREPARE_CACHE_SIZE,
  })
  const schemaLayer = Layer.effectDiscard(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      for (const statement of CURRENT_EXTENSION_SCHEMA_STATEMENTS) {
        yield* sql.unsafe(statement)
      }
    }).pipe(Effect.provide(sqliteLayer)),
  )
  const repositoryLayer = SqliteExtensionLifecycleRepositoryLive.pipe(Layer.provide(sqliteLayer))

  return Layer.mergeAll(schemaLayer, repositoryLayer)
}

const PROJECT_KEY_ID = 'legacy-extension'

/** The columns a release before ADR 0094 read, as the table stores them. */
interface LegacyTrustColumns {
  readonly enabled: number
  readonly trusted: number
  readonly granted_capabilities_json: string
  readonly content_hash: string | null
  readonly package_version: string | null
}

function sqliteLayer(databasePath: string) {
  return SqliteClient.layer({ filename: databasePath, prepareCacheSize: SQLITE_PREPARE_CACHE_SIZE })
}

function runRawSql(databasePath: string, statement: string) {
  return Effect.runPromise(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      return yield* sql.unsafe<LegacyTrustColumns>(statement)
    }).pipe(Effect.provide(sqliteLayer(databasePath))),
  )
}

/** Runs migration 99 through the migration runner, which records it and runs it once. */
function migrateToNoTrust(databasePath: string) {
  return Effect.runPromise(
    runMigrations([EXTENSION_LIFECYCLE_NO_TRUST_MIGRATION]).pipe(
      Effect.provide(sqliteLayer(databasePath)),
    ),
  )
}

/** Writes a row through the repository, then rewrites it as a release before ADR 0094 left it. */
async function writeLegacyRow(input: {
  readonly databasePath: string
  readonly projectPath: string
  readonly legacyColumns: string
}) {
  await Effect.runPromise(
    Effect.gen(function* () {
      const repository = yield* ExtensionLifecycleRepository
      yield* repository.upsert({
        extensionId: PROJECT_KEY_ID,
        scope: { kind: OPENWAGGLE_EXTENSION.SCOPE.PROJECT_KIND, projectPath: input.projectPath },
        enabled: true,
        builtInputHash: null,
        buildStatus: OPENWAGGLE_EXTENSION.BUILD_RUN_STATUS.NOT_RUN,
        buildLog: null,
        loadFailedContentHash: null,
        diagnostics: [],
        installedAt: 1000,
        updatedAt: 2000,
      })
    }).pipe(Effect.provide(makeTestLayer(input.databasePath))),
  )
  await runRawSql(
    input.databasePath,
    `UPDATE extension_lifecycle_state SET ${input.legacyColumns} WHERE extension_id = '${PROJECT_KEY_ID}'`,
  )
}

function readLegacyKey(databasePath: string, projectPath: string) {
  return Effect.runPromise(
    Effect.gen(function* () {
      const repository = yield* ExtensionLifecycleRepository
      return yield* repository.get({
        extensionId: PROJECT_KEY_ID,
        scope: { kind: OPENWAGGLE_EXTENSION.SCOPE.PROJECT_KIND, projectPath },
      })
    }).pipe(Effect.provide(makeTestLayer(databasePath))),
  )
}

describe('SqliteExtensionLifecycleRepositoryLive', () => {
  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-extension-lifecycle-'))
  })

  afterEach(async () => {
    if (tmpRoot) {
      await fs.rm(tmpRoot, { recursive: true, force: true })
    }
  })

  // Migration 99 turns on what a person never turned off; everything else is read as stored.
  describe('rows written before ADR 0094', () => {
    // Each row is how the last action before ADR 0094 left it. A row written once has
    // installed_at = updated_at; a later write moved updated_at on.
    it.each([
      {
        action: 'trusted, enabled and reloaded',
        columns: `enabled = 1, trusted = 1, last_reloaded_at = 3000, reload_status = 'succeeded'`,
        expected: { enabled: true, loadFailedContentHash: null },
      },
      {
        action: 'trusted but never enabled (a lone Trust)',
        columns: `enabled = 0, trusted = 1, installed_at = 1000, updated_at = 1000`,
        expected: { enabled: true, loadFailedContentHash: null },
      },
      {
        action: 'built but never trusted (a lone build approval)',
        columns: `enabled = 0, trusted = 0, installed_at = 1000, updated_at = 1000,
          approved_build_plan_hash = 'approved-input', build_status = 'succeeded'`,
        expected: {
          enabled: true,
          builtInputHash: 'approved-input',
          buildStatus: OPENWAGGLE_EXTENSION.BUILD_RUN_STATUS.SUCCEEDED,
        },
      },
      {
        action: 'turned off by a load failure',
        columns: `enabled = 0, trusted = 1, content_hash = 'failed-hash', reload_status = 'failed'`,
        expected: { enabled: true, loadFailedContentHash: 'failed-hash' },
      },
      {
        action: 'disabled after it was enabled',
        columns: `enabled = 0, trusted = 1, reload_status = 'not-reloaded'`,
        expected: { enabled: false, loadFailedContentHash: null },
      },
      {
        action: 'untrusted',
        columns: `enabled = 0, trusted = 0, approved_build_plan_hash = 'approved-input'`,
        expected: { enabled: false },
      },
      // The known misses: a second write the person made without turning it off keeps it off.
      {
        action: 'trusted, then its build approved',
        columns: `enabled = 0, trusted = 1, approved_build_plan_hash = 'approved-input',
          build_status = 'succeeded'`,
        expected: { enabled: false, builtInputHash: 'approved-input' },
      },
      {
        action: 'enabled, then its update accepted',
        columns: `enabled = 0, trusted = 1, content_hash = 'updated-hash', package_version = '2.0.0'`,
        expected: { enabled: false, loadFailedContentHash: null },
      },
    ])('after migration 99, reads an extension $action', async ({ columns, expected }) => {
      const databasePath = path.join(tmpRoot, 'extensions.sqlite')
      const projectPath = path.join(tmpRoot, 'project')
      await writeLegacyRow({ databasePath, projectPath, legacyColumns: columns })

      await migrateToNoTrust(databasePath)

      expect(await readLegacyKey(databasePath, projectPath)).toMatchObject(expected)
    })

    it('runs once, so a row written once after it and turned off stays off', async () => {
      const databasePath = path.join(tmpRoot, 'extensions.sqlite')
      const projectPath = path.join(tmpRoot, 'project')
      await writeLegacyRow({
        databasePath,
        projectPath,
        legacyColumns: `enabled = 0, trusted = 1, installed_at = 1000, updated_at = 1000`,
      })
      await migrateToNoTrust(databasePath)
      // Now a person turns off an extension that had no row: one write, enabled = 0.
      await runRawSql(
        databasePath,
        `UPDATE extension_lifecycle_state SET enabled = 0, trusted = 0, installed_at = 4000,
           updated_at = 4000 WHERE extension_id = '${PROJECT_KEY_ID}'`,
      )

      await migrateToNoTrust(databasePath)

      expect(await readLegacyKey(databasePath, projectPath)).toMatchObject({ enabled: false })
    })

    it('drops copied package diagnostics and keeps the build and load failures the row owns', async () => {
      const databasePath = path.join(tmpRoot, 'extensions.sqlite')
      const projectPath = path.join(tmpRoot, 'project')
      await writeLegacyRow({
        databasePath,
        projectPath,
        legacyColumns: `diagnostics_json = '${JSON.stringify([
          { severity: 'error', code: 'sdk-incompatible', message: 'copied from discovery' },
          { severity: 'error', code: 'build-failed', message: 'the build failed' },
        ])}'`,
      })

      expect((await readLegacyKey(databasePath, projectPath))?.diagnostics).toEqual([
        { severity: 'error', code: 'build-failed', message: 'the build failed' },
      ])
    })

    it('leaves the old Trust columns as they were when it updates a row', async () => {
      const databasePath = path.join(tmpRoot, 'extensions.sqlite')
      const projectPath = path.join(tmpRoot, 'project')
      await writeLegacyRow({
        databasePath,
        projectPath,
        legacyColumns: `enabled = 1, trusted = 1, granted_capabilities_json = '["sample.invoke"]',
          content_hash = 'pinned-hash', package_version = '1.0.0'`,
      })

      await Effect.runPromise(
        Effect.gen(function* () {
          const repository = yield* ExtensionLifecycleRepository
          const current = yield* repository.get({
            extensionId: PROJECT_KEY_ID,
            scope: { kind: OPENWAGGLE_EXTENSION.SCOPE.PROJECT_KIND, projectPath },
          })
          if (!current) throw new Error('Expected the legacy row.')
          yield* repository.upsert({ ...current, enabled: false, updatedAt: 5000 })
        }).pipe(Effect.provide(makeTestLayer(databasePath))),
      )
      const rows = await runRawSql(
        databasePath,
        `SELECT enabled, trusted, granted_capabilities_json, content_hash, package_version
         FROM extension_lifecycle_state WHERE extension_id = '${PROJECT_KEY_ID}'`,
      )

      expect(rows).toEqual([
        {
          enabled: 0,
          trusted: 1,
          granted_capabilities_json: '["sample.invoke"]',
          content_hash: 'pinned-hash',
          package_version: '1.0.0',
        },
      ])
    })
  })
})
