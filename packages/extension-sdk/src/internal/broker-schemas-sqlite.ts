import * as Schema from 'effect/Schema'
import { OPENWAGGLE_EXTENSION_BROKER } from '../constants.js'
import { nonEmptyStringSchema } from './broker-schemas-core.js'
import { extensionContributionIdSchema, extensionIdSchema } from './manifest-primitives.js'
import * as SchemaCheck from './schema-checks.js'

const SQLITE_DATABASE_NAME_MAX_LENGTH = 64
const SQLITE_DATABASE_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/

/**
 * Windows reserves these device names for any file whose name starts with one, with or without an
 * extension (`con.sqlite`, `aux.v2.sqlite`): opening one does not create a file there.
 */
const WINDOWS_RESERVED_DEVICE_NAME = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/iu

/**
 * Why `value` cannot name a database, or `true`. One rule for the SDK, the broker and the Host's
 * SQLite adapter, since the name becomes a file name there.
 */
export function extensionSqliteDatabaseNameProblem(value: string) {
  if (value !== value.trim()) return 'Must not have leading or trailing whitespace.'
  if (value.length > SQLITE_DATABASE_NAME_MAX_LENGTH) {
    return `Must be at most ${SQLITE_DATABASE_NAME_MAX_LENGTH} characters.`
  }
  if (!SQLITE_DATABASE_NAME_PATTERN.test(value)) {
    return 'Use letters, numbers, dots, underscores, and dashes; start with a letter or number.'
  }
  const [stem = ''] = value.split('.')
  if (WINDOWS_RESERVED_DEVICE_NAME.test(stem)) {
    return `"${stem}" is a reserved device name on Windows; choose another name.`
  }
  return true
}

function isSqliteDatabaseName(value: string) {
  return extensionSqliteDatabaseNameProblem(value)
}

const nonNegativeIntSchema = Schema.Number.pipe(
  Schema.check(SchemaCheck.int()),
  Schema.check(SchemaCheck.nonNegative()),
)

const positiveIntSchema = Schema.Number.pipe(
  Schema.check(SchemaCheck.int()),
  Schema.check(SchemaCheck.positive()),
)

export const extensionSqliteDatabaseNameSchema = Schema.String.pipe(
  Schema.check(SchemaCheck.minLength(1)),
  Schema.check(Schema.makeFilter(isSqliteDatabaseName)),
)

const uint8ArraySchema = Schema.declare(
  (input): input is Uint8Array => input instanceof Uint8Array,
  {
    identifier: 'Uint8Array',
    description: 'a Uint8Array',
  },
)

export const extensionSqliteValueSchema = Schema.Union([
  Schema.String,
  Schema.Number,
  Schema.Boolean,
  Schema.Null,
  uint8ArraySchema,
])

export const extensionSqliteParamsSchema = Schema.Union([
  Schema.Array(extensionSqliteValueSchema),
  Schema.Record(Schema.String, extensionSqliteValueSchema),
])

export const extensionSqliteRowSchema = Schema.Record(Schema.String, extensionSqliteValueSchema)

export const extensionSqliteStatementSchema = Schema.Struct({
  sql: nonEmptyStringSchema,
  params: Schema.optionalKey(extensionSqliteParamsSchema),
})

export const extensionSqliteMigrationSchema = Schema.Struct({
  version: positiveIntSchema,
  name: Schema.optionalKey(nonEmptyStringSchema),
  sql: Schema.Union([
    nonEmptyStringSchema,
    Schema.Array(nonEmptyStringSchema).pipe(Schema.check(SchemaCheck.minItems(1))),
  ]),
})

export const extensionSqliteOpenPayloadSchema = Schema.Struct({
  name: extensionSqliteDatabaseNameSchema,
})

export const extensionSqliteStatementPayloadSchema = Schema.Struct({
  databaseId: nonEmptyStringSchema,
  sql: nonEmptyStringSchema,
  params: Schema.optionalKey(extensionSqliteParamsSchema),
})

export const extensionSqliteQueryPayloadSchema = extensionSqliteStatementPayloadSchema
export const extensionSqliteGetPayloadSchema = extensionSqliteStatementPayloadSchema
export const extensionSqliteRunPayloadSchema = extensionSqliteStatementPayloadSchema

export const extensionSqliteTransactionPayloadSchema = Schema.Struct({
  databaseId: nonEmptyStringSchema,
  statements: Schema.Array(extensionSqliteStatementSchema),
})

export const extensionSqliteMigratePayloadSchema = Schema.Struct({
  databaseId: nonEmptyStringSchema,
  migrations: Schema.Array(extensionSqliteMigrationSchema),
})

export const extensionSqliteClosePayloadSchema = Schema.Struct({
  databaseId: nonEmptyStringSchema,
})

const sqliteRunItemFields = {
  changes: nonNegativeIntSchema,
  lastInsertRowid: Schema.Union([Schema.Number, Schema.String, Schema.Null]),
}

export const extensionSqliteRunItemSchema = Schema.Struct(sqliteRunItemFields)

const sqliteResultBase = {
  extensionId: extensionIdSchema,
  contributionId: extensionContributionIdSchema,
  capability: Schema.Literal(OPENWAGGLE_EXTENSION_BROKER.CAPABILITY.SQLITE),
  databaseId: nonEmptyStringSchema,
}

export const extensionSqliteOpenResultSchema = Schema.Struct({
  ...sqliteResultBase,
  method: Schema.Literal(OPENWAGGLE_EXTENSION_BROKER.METHOD.OPEN),
  name: extensionSqliteDatabaseNameSchema,
})

export const extensionSqliteQueryResultSchema = Schema.Struct({
  ...sqliteResultBase,
  method: Schema.Literal(OPENWAGGLE_EXTENSION_BROKER.METHOD.QUERY),
  rows: Schema.Array(extensionSqliteRowSchema),
})

export const extensionSqliteGetResultSchema = Schema.Struct({
  ...sqliteResultBase,
  method: Schema.Literal(OPENWAGGLE_EXTENSION_BROKER.METHOD.GET),
  row: Schema.NullOr(extensionSqliteRowSchema),
})

export const extensionSqliteRunResultSchema = Schema.Struct({
  ...sqliteResultBase,
  method: Schema.Literal(OPENWAGGLE_EXTENSION_BROKER.METHOD.RUN),
  ...sqliteRunItemFields,
})

export const extensionSqliteTransactionResultSchema = Schema.Struct({
  ...sqliteResultBase,
  method: Schema.Literal(OPENWAGGLE_EXTENSION_BROKER.METHOD.TRANSACTION),
  results: Schema.Array(extensionSqliteRunItemSchema),
})

export const extensionSqliteMigrateResultSchema = Schema.Struct({
  ...sqliteResultBase,
  method: Schema.Literal(OPENWAGGLE_EXTENSION_BROKER.METHOD.MIGRATE),
  currentVersion: nonNegativeIntSchema,
  appliedVersions: Schema.Array(positiveIntSchema),
})

export const extensionSqliteCloseResultSchema = Schema.Struct({
  ...sqliteResultBase,
  method: Schema.Literal(OPENWAGGLE_EXTENSION_BROKER.METHOD.CLOSE),
  closed: Schema.Literal(true),
})
