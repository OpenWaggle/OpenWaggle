import { spawnSync } from 'node:child_process'
import { constants as FS_CONSTANTS } from 'node:fs'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import * as SqlClient from 'effect/sql/SqlClient'
import * as SqliteClient from '../../services/sqlite-client'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { SessionExportResourceResolver } from '../../ports/session-export-resource-resolver'
import { SQLITE_PREPARE_CACHE_SIZE } from '../../services/database-constants'
import {
  FilesystemSessionExportResourceResolverLive,
  openFilesystemSessionExportResource,
} from '../filesystem-session-export-resource-resolver'

describe('Filesystem Session export resource resolver', () => {
  let temporaryRoot = ''

  beforeEach(async () => {
    temporaryRoot = await fs.realpath(
      await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-export-resource-resolver-')),
    )
  })

  afterEach(async () => {
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  it.skipIf(process.platform === 'win32')(
    'rejects a FIFO resource without waiting for a producer',
    async () => {
      const workspace = path.join(temporaryRoot, 'workspace')
      const fifoPath = path.join(workspace, 'resource.pipe')
      await fs.mkdir(workspace)
      expect(spawnSync('mkfifo', [fifoPath]).status).toBe(0)

      const opening = openFilesystemSessionExportResource({
        workspacePath: workspace,
        resourcePath: 'resource.pipe',
      })
      let rescueWriter: Awaited<ReturnType<typeof fs.open>> | undefined
      const outcome = await Promise.race([
        opening.then(
          () => 'opened' as const,
          () => 'rejected' as const,
        ),
        new Promise<'stalled'>((resolve) => {
          setTimeout(() => resolve('stalled'), 500).unref()
        }),
      ])
      if (outcome === 'stalled') {
        rescueWriter = await fs.open(fifoPath, FS_CONSTANTS.O_RDWR | (FS_CONSTANTS.O_NONBLOCK ?? 0))
      }
      try {
        expect(outcome).toBe('rejected')
        await expect(opening).rejects.toThrow('must be a file')
      } finally {
        await rescueWriter?.close()
      }
    },
    2_000,
  )

  it('rejects a workspace handoff after authority was checked instead of opening the new root', async () => {
    const authorizedWorkspace = path.join(temporaryRoot, 'authorized')
    const replacementWorkspace = path.join(temporaryRoot, 'replacement')
    await Promise.all([
      fs.mkdir(authorizedWorkspace),
      fs.mkdir(replacementWorkspace),
      fs.writeFile(path.join(temporaryRoot, 'placeholder'), ''),
    ])
    await fs.writeFile(path.join(replacementWorkspace, 'secret.md'), 'must not be opened')

    const sqlite = SqliteClient.layer({
      filename: path.join(temporaryRoot, 'resolver.sqlite'),
      prepareCacheSize: SQLITE_PREPARE_CACHE_SIZE,
    })
    const schema = Layer.effectDiscard(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* sql.unsafe(`
          CREATE TABLE workspace_resources (
            id TEXT PRIMARY KEY,
            working_path TEXT NOT NULL,
            lifecycle_state TEXT NOT NULL
          )
        `)
        yield* sql.unsafe(`
          CREATE TABLE session_workspace_bindings (
            session_id TEXT PRIMARY KEY,
            workspace_id TEXT NOT NULL
          )
        `)
        yield* sql`
          INSERT INTO workspace_resources (id, working_path, lifecycle_state)
          VALUES (${'workspace-replacement'}, ${replacementWorkspace}, ${'ready'})
        `
        yield* sql`
          INSERT INTO session_workspace_bindings (session_id, workspace_id)
          VALUES (${'session-1'}, ${'workspace-replacement'})
        `
      }).pipe(Effect.provide(sqlite)),
    )
    const layer = Layer.mergeAll(
      sqlite,
      schema,
      FilesystemSessionExportResourceResolverLive.pipe(Layer.provide(sqlite)),
    )

    const outcome = await Effect.runPromise(
      Effect.result(
        Effect.gen(function* () {
          const resolver = yield* SessionExportResourceResolver
          return yield* resolver.resolve({
            sessionId: 'session-1',
            resource: { kind: 'workspace-file', path: 'secret.md' },
            expectedWorkspacePath: authorizedWorkspace,
          })
        }).pipe(Effect.provide(layer)),
      ),
    )

    expect(outcome).toMatchObject({
      _tag: 'Failure',
      failure: {
        message: expect.stringContaining('workspace changed after export resource authorization'),
      },
    })
  })
})
