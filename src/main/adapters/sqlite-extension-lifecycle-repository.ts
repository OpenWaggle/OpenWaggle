import * as SqlClient from 'effect/sql/SqlClient'
import { OPENWAGGLE_EXTENSION } from '@shared/constants/extensions'
import { parseJsonUnknown, Schema, safeDecodeUnknown } from '@shared/schema'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { ExtensionLifecycleRepositoryError } from '../errors'
import type {
  ExtensionLifecycleKey,
  ExtensionLifecycleState,
  ExtensionPackageScope,
} from '../extensions/types'
import { ExtensionLifecycleRepository } from '../ports/extension-lifecycle-repository'
import { EXTENSION_LIFECYCLE_RELOAD_STATUS_COLUMN } from '../services/database-schema'
import {
  booleanToSqlite,
  scopeFromColumns,
  scopeToColumns,
  sqliteToBoolean,
} from './sqlite-extension-scope-columns'

/*
 * ADR 0094 removed Trust, capability grants, build approval, Reload and update approval. The
 * table keeps its columns, and rows written before it are read as they are:
 *
 * - `enabled` is the person's choice. Migration 99 (extension-lifecycle-no-trust-migration.ts)
 *   turned on, once, the rows a lone Trust or build approval wrote and the rows a load failure
 *   turned off; every other row keeps its `enabled`. A found extension with no row is on.
 * - `approved_build_plan_hash` with `build_status` is the last automatic build: an approved build
 *   that succeeded counts as built, so nothing is built again after the upgrade.
 * - `reload_status = 'failed'` with `content_hash` marks files that failed to load.
 * - `trusted`, `granted_capabilities_json`, `package_version`, `last_reloaded_at`, `sdk_range` and
 *   `sdk_compatible` are no longer read. An update leaves them, and `content_hash`, as they were.
 *   A new row gets values an older app would read as untrusted, though an older app refuses the
 *   database once migration 99 has run.
 * - `diagnostics_json` keeps only the build and load failures the row owns. Older rows also hold
 *   copies of package diagnostics from when they were written; discovery reports those fresh.
 */
interface ExtensionLifecycleRow {
  readonly extension_id: string
  readonly scope_kind: string
  readonly scope_id: string
  readonly enabled: number
  readonly content_hash: string | null
  readonly approved_build_plan_hash: string | null
  readonly build_status: string
  readonly build_log: string | null
  readonly reload_status: string
  readonly diagnostics_json: string
  readonly installed_at: number
  readonly updated_at: number
}

const LIFECYCLE_OWNED_DIAGNOSTIC_CODES: ReadonlySet<string> = new Set([
  OPENWAGGLE_EXTENSION.DIAGNOSTIC.CODE.BUILD_FAILED,
  OPENWAGGLE_EXTENSION.DIAGNOSTIC.CODE.BUILD_ARTIFACTS_INVALID,
  OPENWAGGLE_EXTENSION.DIAGNOSTIC.CODE.RUNTIME_LOAD_FAILED,
])

const UNTRUSTED_IN_OLDER_RELEASES = 0
const NO_GRANTS_JSON = '[]'

const extensionDiagnosticsSchema = Schema.mutable(
  Schema.Array(
    Schema.Struct({
      severity: Schema.Literals(OPENWAGGLE_EXTENSION.DIAGNOSTIC.SEVERITIES),
      code: Schema.Literals(OPENWAGGLE_EXTENSION.DIAGNOSTIC.CODES),
      message: Schema.String,
      path: Schema.optionalKey(Schema.String),
    }),
  ),
)
const buildStatusSchema = Schema.Literals(OPENWAGGLE_EXTENSION.BUILD_RUN_STATUSES)

function decodeJsonField<A, I>(schema: Schema.Codec<A, I>, raw: string, fieldName: string) {
  const parsed = parseJsonUnknown(raw)
  const decoded = safeDecodeUnknown(schema, parsed)
  if (!decoded.success) {
    throw new Error(`Invalid ${fieldName}: ${decoded.issues.join('; ')}`)
  }
  return decoded.data
}

function rowToLifecycleState(row: ExtensionLifecycleRow) {
  const decodedBuildStatus = safeDecodeUnknown(buildStatusSchema, row.build_status)
  if (!decodedBuildStatus.success) {
    throw new Error(`Invalid build_status: ${decodedBuildStatus.issues.join('; ')}`)
  }
  const diagnostics = decodeJsonField(
    extensionDiagnosticsSchema,
    row.diagnostics_json,
    'diagnostics_json',
  )

  const state: ExtensionLifecycleState = {
    extensionId: row.extension_id,
    scope: scopeFromColumns(row.scope_kind, row.scope_id, 'extension lifecycle'),
    enabled: sqliteToBoolean(row.enabled),
    builtInputHash: row.approved_build_plan_hash,
    buildStatus: decodedBuildStatus.data,
    buildLog: row.build_log,
    loadFailedContentHash:
      row.reload_status === EXTENSION_LIFECYCLE_RELOAD_STATUS_COLUMN.FAILED
        ? row.content_hash
        : null,
    diagnostics: diagnostics.filter((diagnostic) =>
      LIFECYCLE_OWNED_DIAGNOSTIC_CODES.has(diagnostic.code),
    ),
    installedAt: row.installed_at,
    updatedAt: row.updated_at,
  }
  return state
}

function mapRepositoryError(operation: string, cause: unknown) {
  return new ExtensionLifecycleRepositoryError({ operation, cause })
}

function mapRows(operation: string, rows: readonly ExtensionLifecycleRow[]) {
  return Effect.try({
    try: () => rows.map(rowToLifecycleState),
    catch: (cause) => mapRepositoryError(operation, cause),
  })
}

function getLifecycleState(sql: SqlClient.SqlClient, key: ExtensionLifecycleKey) {
  return Effect.gen(function* () {
    const scope = scopeToColumns(key.scope)
    const rows = yield* sql<ExtensionLifecycleRow>`
      SELECT
        extension_id,
        scope_kind,
        scope_id,
        enabled,
        content_hash,
        approved_build_plan_hash,
        build_status,
        build_log,
        reload_status,
        diagnostics_json,
        installed_at,
        updated_at
      FROM extension_lifecycle_state
      WHERE extension_id = ${key.extensionId}
        AND scope_kind = ${scope.scopeKind}
        AND scope_id = ${scope.scopeId}
      LIMIT 1
    `
    const states = yield* mapRows('get', rows)
    return states[0] ?? null
  }).pipe(Effect.mapError((cause) => mapRepositoryError('get', cause)))
}

function listLifecycleStates(sql: SqlClient.SqlClient, scope: ExtensionPackageScope) {
  return Effect.gen(function* () {
    const columns = scopeToColumns(scope)
    const rows = yield* sql<ExtensionLifecycleRow>`
      SELECT
        extension_id,
        scope_kind,
        scope_id,
        enabled,
        content_hash,
        approved_build_plan_hash,
        build_status,
        build_log,
        reload_status,
        diagnostics_json,
        installed_at,
        updated_at
      FROM extension_lifecycle_state
      WHERE scope_kind = ${columns.scopeKind}
        AND scope_id = ${columns.scopeId}
      ORDER BY extension_id ASC
    `
    return yield* mapRows('list', rows)
  }).pipe(Effect.mapError((cause) => mapRepositoryError('list', cause)))
}

function upsertLifecycleState(sql: SqlClient.SqlClient, state: ExtensionLifecycleState) {
  return Effect.gen(function* () {
    const scope = scopeToColumns(state.scope)
    const reloadStatus =
      state.loadFailedContentHash === null
        ? EXTENSION_LIFECYCLE_RELOAD_STATUS_COLUMN.NOT_RELOADED
        : EXTENSION_LIFECYCLE_RELOAD_STATUS_COLUMN.FAILED
    yield* sql`
      INSERT INTO extension_lifecycle_state (
        extension_id,
        scope_kind,
        scope_id,
        enabled,
        trusted,
        granted_capabilities_json,
        content_hash,
        approved_build_plan_hash,
        build_status,
        build_log,
        reload_status,
        diagnostics_json,
        installed_at,
        updated_at
      )
      VALUES (
        ${state.extensionId},
        ${scope.scopeKind},
        ${scope.scopeId},
        ${booleanToSqlite(state.enabled)},
        ${UNTRUSTED_IN_OLDER_RELEASES},
        ${NO_GRANTS_JSON},
        ${state.loadFailedContentHash},
        ${state.builtInputHash},
        ${state.buildStatus},
        ${state.buildLog},
        ${reloadStatus},
        ${JSON.stringify(state.diagnostics)},
        ${state.installedAt},
        ${state.updatedAt}
      )
      ON CONFLICT(extension_id, scope_kind, scope_id) DO UPDATE SET
        enabled = excluded.enabled,
        content_hash = COALESCE(excluded.content_hash, extension_lifecycle_state.content_hash),
        approved_build_plan_hash = excluded.approved_build_plan_hash,
        build_status = excluded.build_status,
        build_log = excluded.build_log,
        reload_status = excluded.reload_status,
        diagnostics_json = excluded.diagnostics_json,
        updated_at = excluded.updated_at
    `
  }).pipe(Effect.mapError((cause) => mapRepositoryError('upsert', cause)))
}

function deleteLifecycleState(sql: SqlClient.SqlClient, key: ExtensionLifecycleKey) {
  return Effect.gen(function* () {
    const scope = scopeToColumns(key.scope)
    yield* sql`
      DELETE FROM extension_lifecycle_state
      WHERE extension_id = ${key.extensionId}
        AND scope_kind = ${scope.scopeKind}
        AND scope_id = ${scope.scopeId}
    `
  }).pipe(Effect.mapError((cause) => mapRepositoryError('delete', cause)))
}

export const SqliteExtensionLifecycleRepositoryLive = Layer.effect(
  ExtensionLifecycleRepository,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient

    return ExtensionLifecycleRepository.of({
      get: (key) => getLifecycleState(sql, key),
      list: (scope) => listLifecycleStates(sql, scope),
      upsert: (state) => upsertLifecycleState(sql, state),
      delete: (key) => deleteLifecycleState(sql, key),
    })
  }),
)
