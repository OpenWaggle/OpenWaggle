import { describe, expect, expectTypeOf, it, vi } from 'vitest'
import {
  ExtensionCapabilityError,
  OPENWAGGLE_EXTENSION_BROKER,
  type ExtensionBrokerTransport,
  type ExtensionInvokeInput,
} from '../index.js'
import { createExtensionBrokerSdk } from '../testing.js'
import { validateBrokerCapabilityDeclaration } from '../validation.js'

const IDENTITY = {
  extensionId: 'obsidian-memory',
  contributionId: 'openwaggle.trusted-main',
} as const

function auditFor(input: ExtensionInvokeInput) {
  return {
    extensionId: input.extensionId,
    contributionId: input.contributionId,
    capability: input.capability,
    method: input.method,
    scope: input.scope,
    outcome: OPENWAGGLE_EXTENSION_BROKER.OUTCOME.SUCCEEDED,
    timestamp: 1_765_000_000_000,
  }
}

interface NoteIndexRow {
  readonly id: string
  readonly text: string
  readonly embedding: Uint8Array
}

describe('openwaggle.sqlite and openwaggle.embeddings capability declarations', () => {
  it('accepts valid sqlite and embeddings methods and rejects unsupported ones', () => {
    const sqliteMethods = ['open', 'query', 'get', 'run', 'transaction', 'migrate', 'close']
    expect(
      validateBrokerCapabilityDeclaration({ id: 'openwaggle.sqlite', methods: sqliteMethods }),
    ).toEqual({ success: true, value: { id: 'openwaggle.sqlite', methods: sqliteMethods } })

    expect(
      validateBrokerCapabilityDeclaration({
        id: 'openwaggle.sqlite',
        methods: ['drop-everything'],
      }),
    ).toEqual({
      success: false,
      issues: [
        {
          path: '(root)',
          message:
            'Built-in broker capability "openwaggle.sqlite" does not support method "drop-everything".',
        },
      ],
    })

    expect(
      validateBrokerCapabilityDeclaration({
        id: 'openwaggle.embeddings',
        methods: ['info', 'embed'],
      }),
    ).toEqual({
      success: true,
      value: { id: 'openwaggle.embeddings', methods: ['info', 'embed'] },
    })

    expect(
      validateBrokerCapabilityDeclaration({ id: 'openwaggle.embeddings', methods: ['train'] }),
    ).toEqual({
      success: false,
      issues: [
        {
          path: '(root)',
          message:
            'Built-in broker capability "openwaggle.embeddings" does not support method "train".',
        },
      ],
    })
  })
})

describe('sdk.sqlite broker helper', () => {
  it('runs open, migrate, run, query<Row>, get<Row>, transaction, and close with typed rows', async () => {
    const blob = new Uint8Array([1, 2, 3, 4])
    const row = { id: 'note-1', text: 'Hello', embedding: blob }
    const transport = vi.fn<ExtensionBrokerTransport>(async (input) => {
      const base = {
        extensionId: input.extensionId,
        contributionId: input.contributionId,
        capability: OPENWAGGLE_EXTENSION_BROKER.CAPABILITY.SQLITE,
        databaseId: 'db-handle-1',
      }
      const audit = auditFor(input)
      if (input.method === 'open') {
        return { ok: true, value: { ...base, method: 'open', name: 'vault-index' }, audit }
      }
      if (input.method === 'migrate') {
        return {
          ok: true,
          value: { ...base, method: 'migrate', currentVersion: 2, appliedVersions: [1, 2] },
          audit,
        }
      }
      if (input.method === 'run') {
        return {
          ok: true,
          value: { ...base, method: 'run', changes: 1, lastInsertRowid: 42 },
          audit,
        }
      }
      if (input.method === 'query') {
        return { ok: true, value: { ...base, method: 'query', rows: [row] }, audit }
      }
      if (input.method === 'get') {
        const isMissing =
          typeof input.payload === 'object' &&
          input.payload !== null &&
          'sql' in input.payload &&
          String(input.payload.sql).includes('missing')
        return { ok: true, value: { ...base, method: 'get', row: isMissing ? null : row }, audit }
      }
      if (input.method === 'transaction') {
        return {
          ok: true,
          value: {
            ...base,
            method: 'transaction',
            results: [
              { changes: 1, lastInsertRowid: 1 },
              { changes: 1, lastInsertRowid: 2 },
            ],
          },
          audit,
        }
      }
      return { ok: true, value: { ...base, method: 'close', closed: true }, audit }
    })

    const sdk = createExtensionBrokerSdk(transport, IDENTITY)
    expect(sdk.sqlite).toBeDefined()
    if (!sdk.sqlite) return

    const db = await sdk.sqlite.open('vault-index')
    expect(db.name).toBe('vault-index')
    expect(
      await db.migrate([
        { version: 1, name: 'init', sql: 'CREATE TABLE notes (id TEXT PRIMARY KEY, text TEXT)' },
        { version: 2, sql: ['ALTER TABLE notes ADD COLUMN embedding BLOB'] },
      ]),
    ).toEqual({ currentVersion: 2, appliedVersions: [1, 2] })
    expect(await db.run('INSERT INTO notes VALUES (?, ?, ?)', ['note-1', 'Hello', blob])).toEqual({
      changes: 1,
      lastInsertRowid: 42,
    })

    const rows = await db.query<NoteIndexRow>('SELECT id, text, embedding FROM notes')
    expectTypeOf(rows).toEqualTypeOf<readonly NoteIndexRow[]>()
    expect(rows).toEqual([row])

    const found = await db.get<NoteIndexRow>('SELECT * FROM notes WHERE id = ?', ['note-1'])
    expectTypeOf(found).toEqualTypeOf<NoteIndexRow | undefined>()
    expect(found).toEqual(row)
    expect(await db.get<NoteIndexRow>('SELECT * FROM notes WHERE id = "missing"')).toBeUndefined()
    expect(
      await db.transaction([
        { sql: 'INSERT INTO notes VALUES (?, ?, ?)', params: ['a', 'A', blob] },
        { sql: 'INSERT INTO notes VALUES (?, ?, ?)', params: ['b', 'B', blob] },
      ]),
    ).toEqual([
      { changes: 1, lastInsertRowid: 1 },
      { changes: 1, lastInsertRowid: 2 },
    ])
    await db.close()
    expect(transport).toHaveBeenCalledTimes(8)
  })

  it('throws ExtensionCapabilityError on broker rejection or mismatched databaseId', async () => {
    const rejectedSdk = createExtensionBrokerSdk(
      async () => ({
        ok: false,
        error: {
          code: OPENWAGGLE_EXTENSION_BROKER.FAILURE_CODE.UNDECLARED_CAPABILITY,
          message: 'Capability openwaggle.sqlite is not declared.',
        },
      }),
      IDENTITY,
    )
    await expect(rejectedSdk.sqlite?.open('../escape')).rejects.toMatchObject({
      name: 'ExtensionCapabilityError',
      code: 'invalid-payload',
      capability: 'openwaggle.sqlite',
      method: 'open',
    })

    await expect(rejectedSdk.sqlite?.open('vault')).rejects.toMatchObject({
      name: 'ExtensionCapabilityError',
      code: 'undeclared-capability',
      capability: 'openwaggle.sqlite',
      method: 'open',
    })

    const mismatchSdk = createExtensionBrokerSdk(async (input) => {
      const base = {
        extensionId: input.extensionId,
        contributionId: input.contributionId,
        capability: OPENWAGGLE_EXTENSION_BROKER.CAPABILITY.SQLITE,
      }
      return input.method === 'open'
        ? {
            ok: true,
            value: { ...base, databaseId: 'db-expected', method: 'open', name: 'vault' },
            audit: auditFor(input),
          }
        : {
            ok: true,
            value: { ...base, databaseId: 'db-other', method: 'query', rows: [] },
            audit: auditFor(input),
          }
    }, IDENTITY)
    const db = await mismatchSdk.sqlite?.open('vault')
    await expect(db?.query('SELECT 1')).rejects.toBeInstanceOf(ExtensionCapabilityError)
  })
})

describe('sdk.embeddings broker helper', () => {
  it('decodes available and unavailable info() and embed() results cleanly', async () => {
    let available = true
    const transport = vi.fn<ExtensionBrokerTransport>(async (input) => {
      const base = {
        extensionId: input.extensionId,
        contributionId: input.contributionId,
        capability: OPENWAGGLE_EXTENSION_BROKER.CAPABILITY.EMBEDDINGS,
      }
      const audit = auditFor(input)
      if (input.method === 'info') {
        return {
          ok: true,
          value: available
            ? { ...base, method: 'info', available: true, modelId: 'bge-m3-small', dimensions: 384 }
            : {
                ...base,
                method: 'info',
                available: false,
                state: 'downloading',
                message: 'Downloading local embedding model.',
              },
          audit,
        }
      }
      return {
        ok: true,
        value: available
          ? {
              ...base,
              method: 'embed',
              available: true,
              modelId: 'bge-m3-small',
              dimensions: 3,
              vectors: [
                [0.1, 0.2, 0.3],
                [0.4, 0.5, 0.6],
              ],
            }
          : {
              ...base,
              method: 'embed',
              available: false,
              state: 'offline',
              message: 'Model unavailable while offline.',
            },
        audit,
      }
    })

    const sdk = createExtensionBrokerSdk(transport, IDENTITY)
    expect(sdk.embeddings).toBeDefined()
    if (!sdk.embeddings) return

    expect(await sdk.embeddings.info()).toEqual({
      available: true,
      modelId: 'bge-m3-small',
      dimensions: 384,
    })
    expect(await sdk.embeddings.embed({ texts: ['hello', 'world'], purpose: 'passage' })).toEqual({
      available: true,
      modelId: 'bge-m3-small',
      dimensions: 3,
      vectors: [
        [0.1, 0.2, 0.3],
        [0.4, 0.5, 0.6],
      ],
    })

    available = false
    expect(await sdk.embeddings.info()).toEqual({
      available: false,
      state: 'downloading',
      message: 'Downloading local embedding model.',
    })
    expect(await sdk.embeddings.embed({ texts: ['query'], purpose: 'query' })).toEqual({
      available: false,
      state: 'offline',
      message: 'Model unavailable while offline.',
    })
  })
})
