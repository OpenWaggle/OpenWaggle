/**
 * Opt-in Host-managed SQLite capability (`openwaggle.sqlite`) types (ADR 0097).
 *
 * Extensions declare `openwaggle.sqlite` in `openwaggle.extension.json` and call
 * `context.sdk.sqlite?.open(name)` to get an isolated database without bundling native addons.
 */

/** Scalar value accepted as a SQLite bind parameter or returned in a query row. */
export type ExtensionSqliteValue = string | number | boolean | null | Uint8Array

/** Positional or named SQLite bind parameters. */
export type ExtensionSqliteParams =
  | readonly ExtensionSqliteValue[]
  | Readonly<Record<string, ExtensionSqliteValue>>

/** Default row shape returned by `query` and `get` when no explicit `Row` type is supplied. */
export type ExtensionSqliteRow = Readonly<Record<string, ExtensionSqliteValue>>

export interface ExtensionSqliteStatement {
  readonly sql: string
  readonly params?: ExtensionSqliteParams
}

export interface ExtensionSqliteRunResult {
  readonly changes: number
  readonly lastInsertRowid: number | string | null
}

export interface ExtensionSqliteMigration {
  /** Positive integer version applied once in ascending order per database. */
  readonly version: number
  /** Optional human-readable migration name. */
  readonly name?: string
  /** One or more SQL statements executed atomically for this version. */
  readonly sql: string | readonly string[]
}

export interface ExtensionSqliteMigrateResult {
  readonly currentVersion: number
  readonly appliedVersions: readonly number[]
}

export interface ExtensionSqliteDatabase {
  /** The logical database name passed to `sdk.sqlite.open(name)`. */
  readonly name: string
  /** Run a SELECT-style query and return every matching row. */
  readonly query: <Row = ExtensionSqliteRow>(
    sql: string,
    params?: ExtensionSqliteParams,
  ) => Promise<readonly Row[]>
  /** Run a SELECT-style query and return the first matching row, or `undefined` when empty. */
  readonly get: <Row = ExtensionSqliteRow>(
    sql: string,
    params?: ExtensionSqliteParams,
  ) => Promise<Row | undefined>
  /** Execute one write statement (INSERT, UPDATE, DELETE, DDL). */
  readonly run: (sql: string, params?: ExtensionSqliteParams) => Promise<ExtensionSqliteRunResult>
  /** Execute a sequence of statements inside one atomic transaction. */
  readonly transaction: (
    statements: readonly ExtensionSqliteStatement[],
  ) => Promise<readonly ExtensionSqliteRunResult[]>
  /** Apply any pending numbered schema migrations atomically in ascending version order. */
  readonly migrate: (
    migrations: readonly ExtensionSqliteMigration[],
  ) => Promise<ExtensionSqliteMigrateResult>
  /** Close this database handle and release Host resources. */
  readonly close: () => Promise<void>
}

export interface ExtensionSqliteSdk {
  /**
   * Open or create an extension-scoped SQLite database managed by the OpenWaggle Host.
   * `name` must be a simple identifier of at most 64 characters (letters, digits, `.`, `_`, `-`,
   * starting with a letter or digit) whose part before the first dot is not a name Windows
   * reserves for a device (`con`, `prn`, `aux`, `nul`, `com1`-`com9`, `lpt1`-`lpt9`).
   */
  readonly open: (name: string) => Promise<ExtensionSqliteDatabase>
}
