import * as Cause from 'effect/Cause'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Fiber from 'effect/Fiber'
import { describe, expect, it } from 'vitest'
import {
  createTable,
  ids,
  run,
  sqliteErrorOf,
  giveEachTestItsOwnDatabase,
} from './sqlite-client.test-support'

// The expectations were recorded from Effect 3's `@effect/sql-sqlite-node` (sqlite-client.test-support.ts).
giveEachTestItsOwnDatabase()

describe('Host effect/sql client transactions', () => {
  it('commits a transaction and rolls one back on a failure or a defect', async () => {
    const result = await run((sql) =>
      Effect.gen(function* () {
        yield* createTable(sql)
        const value = yield* sql.withTransaction(Effect.as(sql`insert into t (id) values (1)`, 'v'))
        const failed = yield* Effect.exit(
          sql.withTransaction(
            Effect.andThen(sql`insert into t (id) values (2)`, Effect.fail('no')),
          ),
        )
        const died = yield* Effect.exit(
          sql.withTransaction(
            Effect.andThen(sql`insert into t (id) values (3)`, Effect.die(new Error('defect'))),
          ),
        )
        return { value, failed, died, ids: yield* ids(sql) }
      }),
    )

    expect(result.value).toBe('v')
    expect(result.failed).toEqual(Exit.fail('no'))
    expect(Exit.isFailure(result.died) && Cause.hasDies(result.died.cause)).toBe(true)
    expect(result.ids).toEqual([1])
  })

  it('rolls a nested transaction back to its savepoint and keeps the outer one', async () => {
    const result = await run((sql) =>
      Effect.gen(function* () {
        yield* createTable(sql)
        yield* sql.withTransaction(
          Effect.gen(function* () {
            yield* sql`insert into t (id) values (1)`
            yield* sql.withTransaction(
              Effect.gen(function* () {
                yield* sql`insert into t (id) values (2)`
                yield* Effect.exit(
                  sql.withTransaction(
                    Effect.andThen(sql`insert into t (id) values (3)`, Effect.fail('deep')),
                  ),
                )
                yield* sql`insert into t (id) values (4)`
              }),
            )
          }),
        )
        const nestedKept = yield* ids(sql)
        const outerFailed = yield* Effect.exit(
          sql.withTransaction(
            Effect.andThen(
              sql.withTransaction(sql`insert into t (id) values (5)`),
              Effect.fail('outer'),
            ),
          ),
        )
        return { nestedKept, outerFailed, after: yield* ids(sql) }
      }),
    )

    expect(result).toEqual({
      nestedKept: [1, 2, 4],
      outerFailed: Exit.fail('outer'),
      after: [1, 2, 4],
    })
  })

  it('makes a statement wait for a transaction in progress to finish', async () => {
    const log = await run((sql) =>
      Effect.gen(function* () {
        yield* createTable(sql)
        const entries: string[] = []
        const writer = yield* Effect.forkChild(
          sql.withTransaction(
            Effect.gen(function* () {
              yield* sql`insert into t (id) values (1)`
              entries.push('writer inserted 1')
              yield* Effect.sleep(60)
              yield* sql`insert into t (id) values (2)`
              entries.push('writer inserted 2')
            }),
          ),
        )
        yield* Effect.sleep(15)
        entries.push('reader starts')
        entries.push(`reader saw ${(yield* ids(sql)).length}`)
        yield* Fiber.join(writer)
        return entries
      }),
    )

    expect(log).toEqual(['writer inserted 1', 'reader starts', 'writer inserted 2', 'reader saw 2'])
  })

  it('rolls back an interrupted transaction and frees the connection', async () => {
    const result = await run((sql) =>
      Effect.gen(function* () {
        yield* createTable(sql)
        const fiber = yield* Effect.forkChild(
          sql.withTransaction(Effect.andThen(sql`insert into t (id) values (1)`, Effect.never)),
        )
        yield* Effect.sleep(20)
        yield* Fiber.interrupt(fiber)
        const afterInterrupt = yield* ids(sql)
        yield* sql.withTransaction(sql`insert into t (id) values (2)`)
        return { afterInterrupt, after: yield* ids(sql) }
      }),
    )

    expect(result).toEqual({ afterInterrupt: [], after: [2] })
  })

  it('makes a failed COMMIT a defect and rolls the transaction back', async () => {
    const result = await run((sql) =>
      Effect.gen(function* () {
        yield* sql`create table parent (id integer primary key)`
        yield* sql`create table child (id integer primary key, parent integer references parent(id) deferrable initially deferred)`
        const commit = yield* Effect.exit(
          sql.withTransaction(sql`insert into child values (1, 99)`),
        )
        const children = yield* sql`select count(*) as c from child`
        // Effect 3's driver left the connection inside the failed transaction, so every later
        // transaction failed with "cannot start a transaction within a transaction".
        yield* sql.withTransaction(sql`insert into parent values (1)`)
        return { commit, children, parents: yield* sql`select count(*) as c from parent` }
      }),
    )

    expect(Exit.isFailure(result.commit) && Cause.hasDies(result.commit.cause)).toBe(true)
    expect(sqliteErrorOf(result.commit)).toEqual({
      message: 'Failed to execute statement',
      code: 'SQLITE_CONSTRAINT_FOREIGNKEY',
      sqliteMessage: 'FOREIGN KEY constraint failed',
    })
    expect(result.children).toEqual([{ c: 0 }])
    expect(result.parents).toEqual([{ c: 1 }])
  })
})
