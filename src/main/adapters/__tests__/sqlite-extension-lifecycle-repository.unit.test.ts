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

describe('SqliteExtensionLifecycleRepositoryLive', () => {
  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-extension-lifecycle-'))
  })

  afterEach(async () => {
    if (tmpRoot) {
      await fs.rm(tmpRoot, { recursive: true, force: true })
    }
  })

  it('persists lifecycle state by extension and scope', async () => {
    const layer = makeTestLayer(path.join(tmpRoot, 'extensions.sqlite'))
    const now = Date.now()
    const projectPath = path.join(tmpRoot, 'project')

    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const repository = yield* ExtensionLifecycleRepository
        yield* repository.upsert({
          extensionId: 'sample-extension',
          scope: { kind: OPENWAGGLE_EXTENSION.SCOPE.PROJECT_KIND, projectPath },
          enabled: true,
          builtInputHash: 'build-plan-hash',
          buildStatus: OPENWAGGLE_EXTENSION.BUILD_RUN_STATUS.NOT_RUN,
          buildLog: null,
          loadFailedContentHash: null,
          diagnostics: [
            {
              severity: 'error',
              code: 'build-failed',
              message: 'diagnostic kept for display',
            },
          ],
          installedAt: now,
          updatedAt: now,
        })
        return yield* repository.get({
          extensionId: 'sample-extension',
          scope: { kind: OPENWAGGLE_EXTENSION.SCOPE.PROJECT_KIND, projectPath },
        })
      }).pipe(Effect.provide(layer)),
    )

    expect(result).toEqual({
      extensionId: 'sample-extension',
      scope: { kind: OPENWAGGLE_EXTENSION.SCOPE.PROJECT_KIND, projectPath },
      enabled: true,
      builtInputHash: 'build-plan-hash',
      buildStatus: OPENWAGGLE_EXTENSION.BUILD_RUN_STATUS.NOT_RUN,
      buildLog: null,
      loadFailedContentHash: null,
      diagnostics: [
        {
          severity: 'error',
          code: 'build-failed',
          message: 'diagnostic kept for display',
        },
      ],
      installedAt: now,
      updatedAt: now,
    })
  })

  it('lists only lifecycle states for the requested scope', async () => {
    const layer = makeTestLayer(path.join(tmpRoot, 'extensions.sqlite'))
    const projectPath = path.join(tmpRoot, 'project')

    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const repository = yield* ExtensionLifecycleRepository
        yield* repository.upsert({
          extensionId: 'global-extension',
          scope: { kind: OPENWAGGLE_EXTENSION.SCOPE.GLOBAL_KIND },
          enabled: true,
          builtInputHash: null,
          buildStatus: OPENWAGGLE_EXTENSION.BUILD_RUN_STATUS.NOT_RUN,
          buildLog: null,
          loadFailedContentHash: null,
          diagnostics: [],
          installedAt: Date.now(),
          updatedAt: Date.now(),
        })
        yield* repository.upsert({
          extensionId: 'project-extension',
          scope: { kind: OPENWAGGLE_EXTENSION.SCOPE.PROJECT_KIND, projectPath },
          enabled: false,
          builtInputHash: null,
          buildStatus: OPENWAGGLE_EXTENSION.BUILD_RUN_STATUS.NOT_RUN,
          buildLog: null,
          loadFailedContentHash: null,
          diagnostics: [],
          installedAt: Date.now(),
          updatedAt: Date.now(),
        })
        return yield* repository.list({
          kind: OPENWAGGLE_EXTENSION.SCOPE.PROJECT_KIND,
          projectPath,
        })
      }).pipe(Effect.provide(layer)),
    )

    expect(result.map((entry) => entry.extensionId)).toEqual(['project-extension'])
  })

  it('persists a runtime load failure across repository restarts', async () => {
    const databasePath = path.join(tmpRoot, 'extensions.sqlite')
    const projectPath = path.join(tmpRoot, 'project')
    const firstLayer = makeTestLayer(databasePath)
    const reloadedAt = Date.now()

    await Effect.runPromise(
      Effect.gen(function* () {
        const repository = yield* ExtensionLifecycleRepository
        yield* repository.upsert({
          extensionId: 'sample-extension',
          scope: { kind: OPENWAGGLE_EXTENSION.SCOPE.PROJECT_KIND, projectPath },
          enabled: true,
          builtInputHash: null,
          buildStatus: OPENWAGGLE_EXTENSION.BUILD_RUN_STATUS.NOT_RUN,
          buildLog: null,
          loadFailedContentHash: 'failed-content-hash',
          diagnostics: [],
          installedAt: reloadedAt,
          updatedAt: reloadedAt,
        })
      }).pipe(Effect.provide(firstLayer)),
    )

    const secondLayer = makeTestLayer(databasePath)
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const repository = yield* ExtensionLifecycleRepository
        return yield* repository.get({
          extensionId: 'sample-extension',
          scope: { kind: OPENWAGGLE_EXTENSION.SCOPE.PROJECT_KIND, projectPath },
        })
      }).pipe(Effect.provide(secondLayer)),
    )

    expect(result).toMatchObject({
      extensionId: 'sample-extension',
      enabled: true,
      loadFailedContentHash: 'failed-content-hash',
    })
  })

  it('deletes lifecycle state for extension uninstall cleanup', async () => {
    const layer = makeTestLayer(path.join(tmpRoot, 'extensions.sqlite'))
    const projectPath = path.join(tmpRoot, 'project')
    const now = Date.now()

    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const repository = yield* ExtensionLifecycleRepository
        const key = {
          extensionId: 'remove-extension',
          scope: { kind: OPENWAGGLE_EXTENSION.SCOPE.PROJECT_KIND, projectPath },
        } as const
        yield* repository.upsert({
          ...key,
          enabled: true,
          builtInputHash: null,
          buildStatus: OPENWAGGLE_EXTENSION.BUILD_RUN_STATUS.NOT_RUN,
          buildLog: null,
          loadFailedContentHash: null,
          diagnostics: [],
          installedAt: now,
          updatedAt: now,
        })
        const deleteLifecycle = repository.delete
        if (!deleteLifecycle) {
          throw new Error('Expected lifecycle repository delete support.')
        }
        yield* deleteLifecycle(key)
        return yield* repository.get(key)
      }).pipe(Effect.provide(layer)),
    )

    expect(result).toBeNull()
  })

  // ADR 0094 ignores the Trust columns instead of migrating them: what was on stays on, what
})
