import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import * as Cause from 'effect/Cause'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as SqlClient from 'effect/sql/SqlClient'
import { SqlError } from 'effect/sql/SqlError'
import { afterEach, beforeEach, expect } from 'vitest'
import { layer } from '../sqlite-client'

/*
 * The expectations below were recorded from `@effect/sql-sqlite-node` 0.53 on Effect 3, the
 * driver this client replaces, by running the same programs against both. Two outcomes differ
 * on purpose and say so: a failed COMMIT no longer leaves the connection inside the transaction,
 * and the SQLite error sits under the `SqlError`'s reason (`error.cause.cause`), as Effect 4's
 * `SqlError` arranges it.
 */

let directory = ''
let file = ''

/** The current test's database file. */
export function databaseFile() {
  return file
}

/** Gives every test its own database file. */
export function giveEachTestItsOwnDatabase() {
  beforeEach(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'openwaggle-sqlite-client-'))
    file = path.join(directory, 'test.sqlite')
  })

  afterEach(() => {
    fs.rmSync(directory, { recursive: true, force: true })
  })
}

export function run<A, E>(body: (sql: SqlClient.SqlClient) => Effect.Effect<A, E>) {
  return Effect.runPromise(
    Effect.gen(function* () {
      return yield* body(yield* SqlClient.SqlClient)
    }).pipe(Effect.provide(layer({ filename: file }))),
  )
}

export const createTable = (sql: SqlClient.SqlClient) =>
  sql`create table t (id integer primary key, n integer, s text)`

export const ids = (sql: SqlClient.SqlClient) =>
  Effect.map(sql<{ readonly id: number }>`select id from t order by id`, (rows) =>
    rows.map((row) => row.id),
  )

/** The SQLite error a failed statement carries, under the `SqlError`'s reason. */
export function sqliteErrorOf(exit: Exit.Exit<unknown, unknown>) {
  expect(Exit.isFailure(exit)).toBe(true)
  if (Exit.isSuccess(exit)) return undefined
  const error = Cause.squash(exit.cause)
  expect(error).toBeInstanceOf(SqlError)
  const sqlError = error instanceof SqlError ? error : undefined
  const sqliteError: unknown = sqlError?.cause.cause
  return {
    message: sqlError?.message,
    code: sqliteError instanceof Error ? Reflect.get(sqliteError, 'code') : undefined,
    sqliteMessage: sqliteError instanceof Error ? sqliteError.message : undefined,
  }
}
