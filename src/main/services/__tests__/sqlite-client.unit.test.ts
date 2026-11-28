import fs from 'node:fs'
import * as Effect from 'effect/Effect'
import * as SqlClient from 'effect/sql/SqlClient'
import { describe, expect, it } from 'vitest'
import {
  createTable,
  databaseFile,
  run,
  sqliteErrorOf,
  giveEachTestItsOwnDatabase,
} from './sqlite-client.test-support'

// The expectations were recorded from Effect 3's `@effect/sql-sqlite-node` (sqlite-client.test-support.ts).
giveEachTestItsOwnDatabase()

describe('the Host effect/sql client', () => {
  it('returns rows as objects, values as arrays, and a run result from raw', async () => {
    const result = await run((sql) =>
      Effect.gen(function* () {
        yield* createTable(sql)
        const inserted = yield* sql`insert into t values (1, 9007199254740993, 'a')`.raw
        return {
          inserted,
          rows: yield* sql`select * from t`,
          values: yield* sql`select * from t`.values,
          unsafe: yield* sql.unsafe('select ? as x', [7]),
          noRows: yield* sql`update t set s = 'b' where id = 1`,
        }
      }),
    )

    // Without SafeIntegers an integer past 2^53 reads as the nearest number, as before.
    expect(result).toEqual({
      inserted: { changes: 1, lastInsertRowid: 1 },
      rows: [{ id: 1, n: 9007199254740992, s: 'a' }],
      values: [[1, 9007199254740992, 'a']],
      unsafe: [{ x: 7 }],
      noRows: [],
    })
  })

  it('reads integers as bigints only where SafeIntegers is on', async () => {
    const result = await run((sql) =>
      Effect.gen(function* () {
        yield* createTable(sql)
        yield* sql`insert into t values (1, 9007199254740993, 'a')`
        const select = sql<{ readonly n: unknown }>`select n from t`
        const safe = yield* Effect.provideService(select, SqlClient.SafeIntegers, true)
        return { safe: safe[0]?.n, after: (yield* select)[0]?.n }
      }),
    )

    expect(result).toEqual({ safe: 9007199254740993n, after: 9007199254740992 })
  })

  it('binds what better-sqlite3 binds and refuses booleans and dates', async () => {
    const stored = await run((sql) =>
      Effect.gen(function* () {
        yield* sql`create table p (v)`
        for (const value of [null, 2n, new Uint8Array([1, 2]), 'x', 1.5]) {
          yield* sql`insert into p values (${value})`
        }
        return yield* sql<{ readonly type: string }>`select typeof(v) as type from p order by rowid`
      }),
    )
    expect(stored.map((row) => row.type)).toEqual(['null', 'integer', 'blob', 'text', 'real'])

    for (const value of [true, new Date(0)]) {
      const exit = await run((sql) =>
        Effect.exit(
          Effect.andThen(
            sql`create table if not exists p (v)`,
            sql`insert into p values (${value})`,
          ),
        ),
      )
      expect(sqliteErrorOf(exit)).toEqual({
        message: 'Failed to execute statement',
        code: undefined,
        sqliteMessage: 'SQLite3 can only bind numbers, strings, bigints, buffers, and null',
      })
    }
  })

  it('keeps the SQLite error and its code under a failed prepare or statement', async () => {
    const result = await run((sql) =>
      Effect.gen(function* () {
        yield* createTable(sql)
        yield* sql`insert into t (id) values (1)`
        return {
          syntax: sqliteErrorOf(yield* Effect.exit(sql`selec nonsense`)),
          constraint: sqliteErrorOf(yield* Effect.exit(sql`insert into t (id) values (1)`)),
          values: sqliteErrorOf(yield* Effect.exit(sql`select * from nope`.values)),
        }
      }),
    )

    expect(result).toEqual({
      syntax: {
        message: 'Failed to prepare statement',
        code: 'SQLITE_ERROR',
        sqliteMessage: 'near "selec": syntax error',
      },
      constraint: {
        message: 'Failed to execute statement',
        code: 'SQLITE_CONSTRAINT_PRIMARYKEY',
        sqliteMessage: 'UNIQUE constraint failed: t.id',
      },
      values: {
        message: 'Failed to prepare statement',
        code: 'SQLITE_ERROR',
        sqliteMessage: 'no such table: nope',
      },
    })
  })

  it('caches a statement by its SQL text, a failed prepare included', async () => {
    const result = await run((sql) =>
      Effect.gen(function* () {
        const before = yield* Effect.exit(sql`select * from later`)
        yield* sql`create table later (x)`
        return {
          before: sqliteErrorOf(before)?.sqliteMessage,
          cached: sqliteErrorOf(yield* Effect.exit(sql`select * from later`))?.sqliteMessage,
          unprepared: yield* sql`select * from later`.unprepared,
        }
      }),
    )

    expect(result).toEqual({
      before: 'no such table: later',
      cached: 'no such table: later',
      unprepared: [],
    })
  })

  it('opens in WAL with the default busy timeout and closes with its scope', async () => {
    const pragmas = await run((sql) =>
      Effect.all({
        journal: sql`pragma journal_mode`,
        busy: sql`pragma busy_timeout`,
        foreignKeys: sql`pragma foreign_keys`,
      }),
    )

    expect(pragmas).toEqual({
      journal: [{ journal_mode: 'wal' }],
      busy: [{ timeout: 5000 }],
      foreignKeys: [{ foreign_keys: 1 }],
    })
    // The last connection to close checkpoints the WAL and removes it.
    expect(fs.existsSync(`${databaseFile()}-wal`)).toBe(false)
  })
})
