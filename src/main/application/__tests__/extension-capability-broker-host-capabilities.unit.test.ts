import fs from 'node:fs'
import path from 'node:path'
import { OPENWAGGLE_EXTENSION_BROKER } from '@shared/constants/extension-broker'
import {
  createExtensionBrokerSdkFromInvoke,
  ExtensionCapabilityError,
  type ExtensionInvokeResult,
  type ExtensionSdkInvoke,
} from '@shared/extension-sdk'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Layer from 'effect/Layer'
import { describe, expect, it, vi } from 'vitest'
import { makeBetterSqliteExtensionSqliteHost } from '../../adapters/extensions/better-sqlite-extension-sqlite-host'
import { makeSessionEmbeddingExtensionEmbeddingsHost } from '../../adapters/extensions/extension-host-capability-adapters'
import type { SessionEmbeddingModel } from '../../adapters/multilingual-e5-session-embedding-model'
import type { SessionEmbeddingModelAvailability } from '../../adapters/session-embedding-model-files'
import { runPlatformEffect } from '../../platform/platform-services'
import { ExtensionEmbeddingsHost } from '../../ports/extension-host-capabilities'
import { ExtensionSqliteHost } from '../../ports/extension-host-capabilities'
import { AppLogger } from '../../services/logger-service'
import { temporaryTestDirectory } from '../../test-support/temporary-test-directory'
import {
  EXTENSION_EMBEDDINGS_MAX_TEXT_LENGTH,
  EXTENSION_EMBEDDINGS_MAX_TEXTS_PER_CALL,
  routeEmbeddingsCapability,
} from '../extension-capability-broker-host-capabilities'
import { routeSqliteCapability } from '../extension-capability-broker-sqlite'

const LoggerLayer = Layer.succeed(AppLogger, {
  debug: () => Effect.void,
  info: () => Effect.void,
  warn: () => Effect.void,
  error: () => Effect.void,
})

/** The SDK helpers over the two routes, as `invokeExtensionCapability` reaches them once the call is authorized. */
function sdkOver(layer: Layer.Layer<never>, extensionId = 'notes-ext') {
  const invoke: ExtensionSdkInvoke = (request) => {
    const input = {
      invocation: {
        extensionId,
        contributionId: 'openwaggle.trusted-main',
        capability: request.capability,
        method: request.method,
        scope: request.scope,
        ...(request.payload === undefined ? {} : { payload: request.payload }),
      },
      packageScope: { kind: 'global' } as const,
      timestamp: 1,
    }
    const route =
      request.capability === OPENWAGGLE_EXTENSION_BROKER.CAPABILITY.SQLITE
        ? routeSqliteCapability(input)
        : routeEmbeddingsCapability(input)
    return Effect.runPromise(route.pipe(Effect.provide(Layer.mergeAll(LoggerLayer, layer))))
  }
  return { sdk: createExtensionBrokerSdkFromInvoke(invoke), invoke }
}

async function sqliteLayer() {
  const root = path.join(await temporaryTestDirectory('ow-broker-sqlite-'), 'extension-data')
  const fileSystem = await runPlatformEffect(FileSystem.FileSystem.use((fs) => Effect.succeed(fs)))
  const { host, closeAll } = makeBetterSqliteExtensionSqliteHost({ root, fileSystem })
  return {
    root,
    layer: Layer.succeed(ExtensionSqliteHost, host),
    closeAll: () => Effect.runPromise(closeAll),
  }
}

function openedDatabaseId(result: ExtensionInvokeResult) {
  if (result.ok && typeof result.value === 'object' && result.value !== null) {
    if ('databaseId' in result.value && typeof result.value.databaseId === 'string') {
      return result.value.databaseId
    }
  }
  throw new Error('The open call did not return a database handle.')
}

describe('openwaggle.sqlite through the broker', () => {
  it('serves the SDK helper end to end, blobs and all', async () => {
    const { layer, closeAll } = await sqliteLayer()
    const { sdk } = sdkOver(layer)
    const db = await sdk.sqlite?.open('notes')
    expect(db?.name).toBe('notes')
    if (db === undefined) throw new Error('sqlite namespace missing')

    expect(
      await db.migrate([
        { version: 1, sql: 'CREATE TABLE note (id INTEGER PRIMARY KEY, body, raw)' },
      ]),
    ).toEqual({ currentVersion: 1, appliedVersions: [1] })
    const inserted = await db.run('INSERT INTO note (body, raw) VALUES (?, ?)', [
      'über',
      new Uint8Array([1, 2, 3]),
    ])
    expect(inserted).toEqual({ changes: 1, lastInsertRowid: 1 })
    await db.transaction([
      { sql: 'INSERT INTO note (body) VALUES (:body)', params: { body: 'two' } },
      { sql: 'UPDATE note SET body = ? WHERE id = ?', params: ['first', 1] },
    ])

    expect(await db.query('SELECT id, body FROM note ORDER BY id')).toEqual([
      { id: 1, body: 'first' },
      { id: 2, body: 'two' },
    ])
    expect(await db.get('SELECT raw FROM note WHERE id = 1')).toEqual({
      raw: new Uint8Array([1, 2, 3]),
    })
    expect(await db.get('SELECT * FROM note WHERE id = 99')).toBeUndefined()

    // Runtime SQLite failures return host-error with the SQLite message, not invalid-payload.
    await expect(db.query('SELECT * FROM missing_table')).rejects.toMatchObject({
      name: 'ExtensionCapabilityError',
      code: OPENWAGGLE_EXTENSION_BROKER.FAILURE_CODE.HOST_ERROR,
      message: expect.stringMatching(/no such table: missing_table/u),
    })

    await db.close()
    await expect(db.query('SELECT 1')).rejects.toMatchObject({
      name: 'ExtensionCapabilityError',
      code: OPENWAGGLE_EXTENSION_BROKER.FAILURE_CODE.HOST_ERROR,
      message: expect.stringMatching(/unknown or closed/u),
    })
    await closeAll()
  })

  it('closes only the handle that called close, whichever side opened the database', async () => {
    const { layer, closeAll } = await sqliteLayer()
    // One SDK per side, as the trusted main module and a settings section frame each get theirs.
    const main = sdkOver(layer).sdk.sqlite
    const frame = sdkOver(layer).sdk.sqlite
    const mainDb = await main?.open('shared')
    const frameDb = await frame?.open('shared')
    if (mainDb === undefined || frameDb === undefined) throw new Error('sqlite namespace missing')
    await mainDb.run('CREATE TABLE kept (x)')

    await frameDb.close()

    await expect(frameDb.query('SELECT * FROM kept')).rejects.toMatchObject({
      name: 'ExtensionCapabilityError',
      message: expect.stringMatching(/unknown or closed/u),
    })
    expect(await mainDb.query('SELECT * FROM kept')).toEqual([])
    await mainDb.run('INSERT INTO kept (x) VALUES (1)')
    expect(await mainDb.query('SELECT x FROM kept')).toEqual([{ x: 1 }])
    await closeAll()
  })

  it.each(['', '../escape', 'a/b', '.hidden', ' padded', 'x'.repeat(65), 'with space', 'c:\\temp'])(
    'rejects the database name %j and creates no file',
    async (name) => {
      const { layer, root, closeAll } = await sqliteLayer()
      const { sdk, invoke } = sdkOver(layer)

      await expect(sdk.sqlite?.open(name)).rejects.toBeInstanceOf(ExtensionCapabilityError)
      // A caller that skips the SDK's own check meets the broker's.
      const raw = await invoke({
        capability: OPENWAGGLE_EXTENSION_BROKER.CAPABILITY.SQLITE,
        method: OPENWAGGLE_EXTENSION_BROKER.METHOD.OPEN,
        scope: { kind: 'app' },
        payload: { name },
      })
      expect(raw).toMatchObject({
        ok: false,
        error: { code: OPENWAGGLE_EXTENSION_BROKER.FAILURE_CODE.INVALID_PAYLOAD },
      })
      expect(fs.existsSync(root)).toBe(false)
      await closeAll()
    },
  )

  it('never lets one extension use the handle of another', async () => {
    const { layer, closeAll } = await sqliteLayer()
    const mine = sdkOver(layer, 'notes-ext')
    const theirs = sdkOver(layer, 'other-ext')
    const db = await mine.sdk.sqlite?.open('main')
    await db?.run('CREATE TABLE secrets (v)')
    const opened = await mine.invoke({
      capability: OPENWAGGLE_EXTENSION_BROKER.CAPABILITY.SQLITE,
      method: OPENWAGGLE_EXTENSION_BROKER.METHOD.OPEN,
      scope: { kind: 'app' },
      payload: { name: 'main' },
    })
    const databaseId = openedDatabaseId(opened)

    const stolen = await theirs.invoke({
      capability: OPENWAGGLE_EXTENSION_BROKER.CAPABILITY.SQLITE,
      method: OPENWAGGLE_EXTENSION_BROKER.METHOD.QUERY,
      scope: { kind: 'app' },
      payload: { databaseId, sql: 'SELECT * FROM secrets' },
    })

    expect(stolen).toMatchObject({
      ok: false,
      error: { message: expect.stringMatching(/unknown or closed/u) },
    })
    await closeAll()
  })

  it('answers unsupported-capability where the runtime has no SQLite host', async () => {
    const { sdk } = sdkOver(Layer.empty)
    await expect(sdk.sqlite?.open('main')).rejects.toMatchObject({
      code: OPENWAGGLE_EXTENSION_BROKER.FAILURE_CODE.UNSUPPORTED_CAPABILITY,
    })
  })
})

function fakeModel(availability: SessionEmbeddingModelAvailability) {
  const embedQueries = vi.fn(async (texts: readonly string[]) =>
    texts.map(() => new Float32Array([0.5, 0.25])),
  )
  const model: SessionEmbeddingModel = {
    metadata: { id: 'test/e5', revision: 'r1', dimensions: 2, dtype: 'q8' },
    embedQueries,
    embedPassages: async (texts) => texts.map(() => new Float32Array([0, 1])),
    availability: async () => availability,
  }
  return {
    embedQueries,
    layer: Layer.succeed(
      ExtensionEmbeddingsHost,
      makeSessionEmbeddingExtensionEmbeddingsHost({ loadModel: async () => model }),
    ),
  }
}

describe('openwaggle.embeddings through the broker', () => {
  it('serves info and embed from the shared model', async () => {
    const { layer } = fakeModel({ state: 'ready' })
    const { sdk } = sdkOver(layer)

    expect(await sdk.embeddings?.info()).toEqual({
      available: true,
      modelId: 'test/e5',
      dimensions: 2,
    })
    expect(await sdk.embeddings?.embed({ texts: ['a', 'b'], purpose: 'passage' })).toEqual({
      available: true,
      modelId: 'test/e5',
      dimensions: 2,
      vectors: [
        [0, 1],
        [0, 1],
      ],
    })
  })

  it('returns the unavailable union, not an error, while the model is missing', async () => {
    const { layer, embedQueries } = fakeModel({ state: 'missing' })
    const { sdk } = sdkOver(layer)

    expect(await sdk.embeddings?.info()).toMatchObject({ available: false, state: 'missing' })
    expect(await sdk.embeddings?.embed({ texts: ['a'], purpose: 'query' })).toMatchObject({
      available: false,
      state: 'missing',
    })
    expect(embedQueries).not.toHaveBeenCalled()
  })

  it('refuses a call over the text count or length limits', async () => {
    const { layer, embedQueries } = fakeModel({ state: 'ready' })
    const { sdk } = sdkOver(layer)
    const tooMany = Array.from({ length: EXTENSION_EMBEDDINGS_MAX_TEXTS_PER_CALL + 1 }, () => 'x')
    const tooLong = ['ok', 'x'.repeat(EXTENSION_EMBEDDINGS_MAX_TEXT_LENGTH + 1)]

    await expect(sdk.embeddings?.embed({ texts: tooMany, purpose: 'query' })).rejects.toMatchObject(
      {
        code: OPENWAGGLE_EXTENSION_BROKER.FAILURE_CODE.INVALID_PAYLOAD,
        message: expect.stringMatching(/at most 64 texts/u),
      },
    )
    await expect(sdk.embeddings?.embed({ texts: tooLong, purpose: 'query' })).rejects.toMatchObject(
      {
        message: expect.stringMatching(/Text 1 is longer than 8192/u),
      },
    )
    const atLimit = Array.from({ length: EXTENSION_EMBEDDINGS_MAX_TEXTS_PER_CALL }, () =>
      'x'.repeat(EXTENSION_EMBEDDINGS_MAX_TEXT_LENGTH),
    )
    expect(await sdk.embeddings?.embed({ texts: atLimit, purpose: 'query' })).toMatchObject({
      available: true,
    })
    expect(embedQueries).toHaveBeenCalledTimes(1)
  })

  it('answers unsupported-capability where the runtime has no embedding host', async () => {
    const { sdk } = sdkOver(Layer.empty)
    await expect(sdk.embeddings?.info()).rejects.toMatchObject({
      code: OPENWAGGLE_EXTENSION_BROKER.FAILURE_CODE.UNSUPPORTED_CAPABILITY,
    })
  })
})
