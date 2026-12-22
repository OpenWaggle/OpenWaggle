import * as Schema from 'effect/Schema'
import { ExtensionCapabilityError } from '../capability-error.js'
import { OPENWAGGLE_EXTENSION_BROKER } from '../constants.js'
import type { ExtensionSdkInvoke } from '../sdk-types.js'
import type {
  ExtensionSqliteDatabase,
  ExtensionSqliteMigrateResult,
  ExtensionSqliteRow,
  ExtensionSqliteRunResult,
  ExtensionSqliteSdk,
} from '../sqlite.js'
import {
  extensionSqliteClosePayloadSchema,
  extensionSqliteCloseResultSchema,
  extensionSqliteGetPayloadSchema,
  extensionSqliteGetResultSchema,
  extensionSqliteMigratePayloadSchema,
  extensionSqliteMigrateResultSchema,
  extensionSqliteOpenPayloadSchema,
  extensionSqliteOpenResultSchema,
  extensionSqliteQueryPayloadSchema,
  extensionSqliteQueryResultSchema,
  extensionSqliteRunPayloadSchema,
  extensionSqliteRunResultSchema,
  extensionSqliteTransactionPayloadSchema,
  extensionSqliteTransactionResultSchema,
} from './broker-schemas-sqlite.js'
import { toDecodedOperationResult } from './broker-validation.js'
import { formatValidationIssue, validateWithSchema } from './schema.js'

const APP_SCOPE = { kind: 'app' } as const
const SQLITE_CAPABILITY = OPENWAGGLE_EXTENSION_BROKER.CAPABILITY.SQLITE
const SQLITE_PAYLOAD_ERROR = 'Invalid SQLite capability request payload.'
const SQLITE_RESULT_ERROR = 'Extension broker returned an invalid SQLite capability result.'

function forDatabase<TValue extends { readonly databaseId: string }, TEncoded>(
  schema: Schema.Codec<TValue, TEncoded>,
  databaseId: string,
) {
  return schema.pipe(
    Schema.check(
      Schema.makeFilter(
        (value) =>
          value.databaseId === databaseId || {
            path: ['databaseId'],
            issue: 'Must be the SQLite database handle the request named.',
          },
      ),
    ),
  )
}

async function invokeSqlite<TPayload, TPayloadEncoded, TValue, TEncoded>(input: {
  readonly invoke: ExtensionSdkInvoke
  readonly method: string
  readonly payload: unknown
  readonly payloadSchema: Schema.Codec<TPayload, TPayloadEncoded>
  readonly schema: Schema.Codec<TValue, TEncoded>
}) {
  const checkedPayload = validateWithSchema(input.payloadSchema, input.payload)
  if (!checkedPayload.success) {
    throw new ExtensionCapabilityError({
      code: OPENWAGGLE_EXTENSION_BROKER.FAILURE_CODE.INVALID_PAYLOAD,
      capability: SQLITE_CAPABILITY,
      method: input.method,
      message: SQLITE_PAYLOAD_ERROR,
      issues: checkedPayload.issues.map(formatValidationIssue),
    })
  }
  const raw = await input.invoke({
    capability: SQLITE_CAPABILITY,
    method: input.method,
    scope: APP_SCOPE,
    payload: checkedPayload.value,
  })
  const decoded = toDecodedOperationResult(raw, input.schema, SQLITE_RESULT_ERROR)
  if (!decoded.ok) {
    throw new ExtensionCapabilityError({
      code: decoded.error.code,
      capability: SQLITE_CAPABILITY,
      method: input.method,
      message: decoded.error.message,
      ...(decoded.error.issues !== undefined ? { issues: decoded.error.issues } : {}),
    })
  }
  return decoded.value
}

function createSqliteDatabaseHandle(invoke: ExtensionSdkInvoke, databaseId: string, name: string) {
  const handle: ExtensionSqliteDatabase = {
    name,
    query: async <Row = ExtensionSqliteRow>(
      sql: string,
      params?: Parameters<ExtensionSqliteDatabase['query']>[1],
    ) => {
      const value = await invokeSqlite({
        invoke,
        method: OPENWAGGLE_EXTENSION_BROKER.METHOD.QUERY,
        payload: {
          databaseId,
          sql,
          ...(params !== undefined ? { params } : {}),
        },
        payloadSchema: extensionSqliteQueryPayloadSchema,
        schema: forDatabase(extensionSqliteQueryResultSchema, databaseId),
      })
      const isRow = (row: unknown): row is Row => typeof row === 'object' && row !== null
      const rows: Row[] = []
      for (const row of value.rows) {
        if (isRow(row)) rows.push(row)
      }
      return rows
    },
    get: async <Row = ExtensionSqliteRow>(
      sql: string,
      params?: Parameters<ExtensionSqliteDatabase['get']>[1],
    ) => {
      const value = await invokeSqlite({
        invoke,
        method: OPENWAGGLE_EXTENSION_BROKER.METHOD.GET,
        payload: {
          databaseId,
          sql,
          ...(params !== undefined ? { params } : {}),
        },
        payloadSchema: extensionSqliteGetPayloadSchema,
        schema: forDatabase(extensionSqliteGetResultSchema, databaseId),
      })
      if (value.row === null) return undefined
      const isRow = (row: unknown): row is Row => typeof row === 'object' && row !== null
      return isRow(value.row) ? value.row : undefined
    },
    run: async (sql, params) => {
      const value = await invokeSqlite({
        invoke,
        method: OPENWAGGLE_EXTENSION_BROKER.METHOD.RUN,
        payload: {
          databaseId,
          sql,
          ...(params !== undefined ? { params } : {}),
        },
        payloadSchema: extensionSqliteRunPayloadSchema,
        schema: forDatabase(extensionSqliteRunResultSchema, databaseId),
      })
      return {
        changes: value.changes,
        lastInsertRowid: value.lastInsertRowid,
      } satisfies ExtensionSqliteRunResult
    },
    transaction: async (statements) => {
      const value = await invokeSqlite({
        invoke,
        method: OPENWAGGLE_EXTENSION_BROKER.METHOD.TRANSACTION,
        payload: { databaseId, statements },
        payloadSchema: extensionSqliteTransactionPayloadSchema,
        schema: forDatabase(extensionSqliteTransactionResultSchema, databaseId),
      })
      return value.results.map(
        (item) =>
          ({
            changes: item.changes,
            lastInsertRowid: item.lastInsertRowid,
          }) satisfies ExtensionSqliteRunResult,
      )
    },
    migrate: async (migrations) => {
      const value = await invokeSqlite({
        invoke,
        method: OPENWAGGLE_EXTENSION_BROKER.METHOD.MIGRATE,
        payload: { databaseId, migrations },
        payloadSchema: extensionSqliteMigratePayloadSchema,
        schema: forDatabase(extensionSqliteMigrateResultSchema, databaseId),
      })
      return {
        currentVersion: value.currentVersion,
        appliedVersions: value.appliedVersions,
      } satisfies ExtensionSqliteMigrateResult
    },
    close: async () => {
      await invokeSqlite({
        invoke,
        method: OPENWAGGLE_EXTENSION_BROKER.METHOD.CLOSE,
        payload: { databaseId },
        payloadSchema: extensionSqliteClosePayloadSchema,
        schema: forDatabase(extensionSqliteCloseResultSchema, databaseId),
      })
    },
  }
  return handle
}

export function createExtensionSqliteSdk(invoke: ExtensionSdkInvoke) {
  const sdk: ExtensionSqliteSdk = {
    open: async (name) => {
      const value = await invokeSqlite({
        invoke,
        method: OPENWAGGLE_EXTENSION_BROKER.METHOD.OPEN,
        payload: { name },
        payloadSchema: extensionSqliteOpenPayloadSchema,
        schema: extensionSqliteOpenResultSchema,
      })
      return createSqliteDatabaseHandle(invoke, value.databaseId, value.name)
    },
  }
  return sdk
}
