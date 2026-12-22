/**
 * The Host's `effect/sql` client, on better-sqlite3.
 *
 * Effect 4's `@effect/sql-sqlite-node` runs on `node:sqlite`, which would put a second copy of
 * SQLite in the Host process beside the better-sqlite3 build `openHostSqliteDatabase` uses
 * (docs/system-architecture.md#one-sqlite-library). This module keeps the Effect 3 driver's
 * behaviour on better-sqlite3, ported from `@effect/sql-sqlite-node` 0.53 (MIT, Effect
 * contributors) onto Effect 4's `effect/sql`:
 *
 * - one connection, opened when the layer is built and closed with its scope; opening it or
 *   switching it to WAL throws, so a failure is a defect, as before;
 * - `journal_mode = WAL` on every connection, and better-sqlite3's default 5 s busy timeout;
 * - prepared statements cached by SQL text (200 by default, ten minutes each), failures included;
 * - statements and transactions serialized through one permit. A transaction holds the
 *   permit from `BEGIN` to `COMMIT` or `ROLLBACK`; nested transactions use savepoints that are
 *   rolled back on failure and never released. A failed `COMMIT` or `ROLLBACK` is a defect; after
 *   a failed `COMMIT` the transaction is rolled back before the connection is used again, and a
 *   `ROLLBACK` runs only while SQLite still has a transaction open;
 * - a statement or prepare failure is a typed `SqlError` whose reason carries the SQLite error.
 */
import Sqlite from 'better-sqlite3'
import * as Cache from 'effect/Cache'
import * as Context from 'effect/Context'
import * as Duration from 'effect/Duration'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as Reactivity from 'effect/reactivity/Reactivity'
import * as Semaphore from 'effect/Semaphore'
import * as Client from 'effect/sql/SqlClient'
import type { Connection } from 'effect/sql/SqlConnection'
import { classifySqliteError, SqlError } from 'effect/sql/SqlError'
import * as Statement from 'effect/sql/Statement'
import * as Stream from 'effect/Stream'
import {
  classifySqliteStatement,
  DEFAULT_SYNC_STALL_THRESHOLD_MS,
  hostSyncStallTracker,
} from '../utils/sync-stall-attribution'

const ATTR_DB_SYSTEM_NAME = 'db.system.name'
/** A prepared statement: its rows are objects, or arrays once switched to raw mode. */
type Statement = Sqlite.Statement<unknown[], object>

const DEFAULT_PREPARE_CACHE_SIZE = 200
const PREPARE_CACHE_TTL = Duration.minutes(10)

export interface SqliteClientConfig {
  readonly filename: string
  readonly prepareCacheSize?: number
}

export interface SqliteClient extends Client.SqlClient {
  readonly config: SqliteClientConfig
}

export const SqliteClient = Context.Service<SqliteClient>('@openwaggle/SqliteClient')

interface BetterSqliteConnection extends Connection {
  readonly inTransaction: () => boolean
}

function sqlError(cause: unknown, message: string, operation: string) {
  return new SqlError({ reason: classifySqliteError(cause, { message, operation }) })
}

const openConnection = (options: SqliteClientConfig) =>
  Effect.gen(function* () {
    const db = yield* Effect.acquireRelease(
      Effect.sync(() => new Sqlite(options.filename)),
      (database) => Effect.sync(() => database.close()),
    )
    db.pragma('journal_mode = WAL')

    const prepare = (sql: string) =>
      Effect.try({
        try: () => db.prepare<unknown[], object>(sql),
        catch: (cause) => sqlError(cause, 'Failed to prepare statement', 'prepare'),
      })
    const prepareCache = yield* Cache.make({
      capacity: options.prepareCacheSize ?? DEFAULT_PREPARE_CACHE_SIZE,
      timeToLive: PREPARE_CACHE_TTL,
      lookup: prepare,
    })

    const safeIntegers = (statement: Statement) =>
      Effect.withFiber((fiber) =>
        Effect.succeed(statement.safeIntegers(Context.get(fiber.context, Client.SafeIntegers))),
      )
    const attempt = <A>(statement: Statement, run: () => A) =>
      Effect.flatMap(safeIntegers(statement), () =>
        Effect.try({
          try: () => {
            const startedAt = performance.now()
            let rowCount: number | undefined
            try {
              const result = run()
              if (Array.isArray(result)) rowCount = result.length
              return result
            } finally {
              const durationMs = performance.now() - startedAt
              if (durationMs >= DEFAULT_SYNC_STALL_THRESHOLD_MS) {
                hostSyncStallTracker.record(
                  classifySqliteStatement(statement.source),
                  durationMs,
                  rowCount === undefined ? undefined : { count: rowCount },
                )
              }
            }
          },
          catch: (cause) => sqlError(cause, 'Failed to execute statement', 'execute'),
        }),
      )
    /** Rows for a statement that returns data, nothing for one that does not. */
    const rows = (statement: Statement, params: readonly unknown[]) =>
      attempt(statement, () => {
        if (statement.reader) return statement.all(...params)
        statement.run(...params)
        return []
      })
    /** Like `rows`, but a statement that returns no data gives its run result. */
    const raw = (statement: Statement, params: readonly unknown[]) =>
      attempt(statement, () =>
        statement.reader ? statement.all(...params) : statement.run(...params),
      )
    const values = (statement: Statement, params: readonly unknown[]) =>
      attempt(statement, () => {
        if (!statement.reader) {
          statement.run(...params)
          return []
        }
        statement.raw(true)
        try {
          return statement.all(...params).filter((row) => Array.isArray(row))
        } finally {
          statement.raw(false)
        }
      })
    const cached = (sql: string) => Cache.get(prepareCache, sql)

    const connection: BetterSqliteConnection = {
      inTransaction: () => db.inTransaction,
      execute(sql, params, transformRows) {
        const result = Effect.flatMap(cached(sql), (statement) => rows(statement, params))
        return transformRows ? Effect.map(result, transformRows) : result
      },
      executeRaw(sql, params) {
        return Effect.flatMap(cached(sql), (statement) => raw(statement, params))
      },
      executeValues(sql, params) {
        return Effect.flatMap(cached(sql), (statement) => values(statement, params))
      },
      executeValuesUnprepared(sql, params) {
        return Effect.flatMap(prepare(sql), (statement) => values(statement, params))
      },
      executeUnprepared(sql, params, transformRows) {
        const result = Effect.flatMap(prepare(sql), (statement) => rows(statement, params))
        return transformRows ? Effect.map(result, transformRows) : result
      },
      executeStream() {
        return Stream.die(new Error('executeStream not implemented'))
      },
    }
    return connection
  })

/**
 * A client on one better-sqlite3 connection, closed when the scope closes. Statements outside a
 * transaction and whole transactions take turns on the connection.
 */
export const make = (options: SqliteClientConfig) =>
  Effect.gen(function* () {
    const connection = yield* openConnection(options)
    const { acquirer, borrower, isTransaction, onCommitFailure, transactionAcquirer } =
      Client.makeSqliteAcquirers({
        connection: Effect.succeed(connection),
        semaphore: yield* Semaphore.make(1),
        isTransaction: (conn) => conn.inTransaction(),
      })
    const client = yield* Client.make({
      driver: 'better-sqlite3',
      acquirer,
      borrower,
      transactionAcquirer,
      isTransaction,
      compiler: Statement.makeCompilerSqlite(),
      // A failed COMMIT stays a defect, as in Effect 3; the transaction is rolled back first so
      // the connection is not left inside it.
      commit: (conn) => Effect.orDie(conn.executeUnprepared('COMMIT', [], undefined)),
      onCommitFailure,
      spanAttributes: [[ATTR_DB_SYSTEM_NAME, 'sqlite']],
    })
    return Object.assign(client, { config: options })
  })

export const layer = (config: SqliteClientConfig) =>
  Layer.effectContext(
    Effect.map(make(config), (client) =>
      Context.make(SqliteClient, client).pipe(Context.add(Client.SqlClient, client)),
    ),
  ).pipe(Layer.provide(Reactivity.layer))
