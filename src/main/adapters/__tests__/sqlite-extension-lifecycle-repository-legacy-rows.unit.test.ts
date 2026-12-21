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
import { CURRENT_EXTENSION_SCHEMA_STATEMENTS } from '../../services/database-schema'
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

function runRawSql(databasePath: string, statement: string) {
  return Effect.runPromise(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      return yield* sql.unsafe<LegacyTrustColumns>(statement)
    }).pipe(
      Effect.provide(
        SqliteClient.layer({ filename: databasePath, prepareCacheSize: SQLITE_PREPARE_CACHE_SIZE }),
      ),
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

  // was off stays off, and nothing is asked.
  describe('rows written before ADR 0094', () => {
    it('keeps a trusted, enabled extension on and counts its approved successful build as built', async () => {
      const databasePath = path.join(tmpRoot, 'extensions.sqlite')
      const projectPath = path.join(tmpRoot, 'project')
      await writeLegacyRow({
        databasePath,
        projectPath,
        legacyColumns: `enabled = 1, trusted = 1, granted_capabilities_json = '["sample.invoke","trusted-main"]',
          content_hash = 'pinned-hash', approved_build_plan_hash = 'approved-input',
          build_status = 'succeeded', reload_status = 'succeeded', last_reloaded_at = 3000`,
      })

      expect(await readLegacyKey(databasePath, projectPath)).toMatchObject({
        enabled: true,
        builtInputHash: 'approved-input',
        buildStatus: OPENWAGGLE_EXTENSION.BUILD_RUN_STATUS.SUCCEEDED,
        loadFailedContentHash: null,
      })
    })

    it('keeps an extension that was turned off turned off', async () => {
      const databasePath = path.join(tmpRoot, 'extensions.sqlite')
      const projectPath = path.join(tmpRoot, 'project')
      await writeLegacyRow({
        databasePath,
        projectPath,
        legacyColumns: `enabled = 0, trusted = 1, content_hash = 'pinned-hash', reload_status = 'not-reloaded'`,
      })

      expect(await readLegacyKey(databasePath, projectPath)).toMatchObject({
        enabled: false,
        loadFailedContentHash: null,
      })
    })

    it('reads a failed runtime load as a load failure of the files it pinned', async () => {
      const databasePath = path.join(tmpRoot, 'extensions.sqlite')
      const projectPath = path.join(tmpRoot, 'project')
      await writeLegacyRow({
        databasePath,
        projectPath,
        legacyColumns: `enabled = 0, trusted = 1, content_hash = 'failed-hash', reload_status = 'failed'`,
      })

      expect(await readLegacyKey(databasePath, projectPath)).toMatchObject({
        enabled: false,
        loadFailedContentHash: 'failed-hash',
      })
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
