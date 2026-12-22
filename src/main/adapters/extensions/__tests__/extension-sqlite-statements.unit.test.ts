import * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'
import { makeHost, notes, opened } from './extension-sqlite-test-support'

describe('Host-managed extension SQLite statements', () => {
  it('migrates by user_version, one atomic version at a time', async () => {
    const made = await makeHost()
    const db = await opened(made, notes)
    const migrate = (migrations: Parameters<typeof made.host.migrate>[0]['migrations']) =>
      Effect.runPromise(made.host.migrate({ ...db, migrations }))

    expect(
      await migrate([
        { version: 2, sql: ['CREATE TABLE b (x)', 'INSERT INTO b VALUES (1)'] },
        { version: 1, sql: 'CREATE TABLE a (x); CREATE INDEX a_x ON a (x);' },
      ]),
    ).toEqual({ currentVersion: 2, appliedVersions: [1, 2] })
    expect(await migrate([{ version: 2, sql: 'CREATE TABLE b (x)' }])).toEqual({
      currentVersion: 2,
      appliedVersions: [],
    })

    const failing = Effect.runPromise(
      Effect.flip(
        made.host.migrate({
          ...db,
          migrations: [
            { version: 3, sql: 'CREATE TABLE c (x)' },
            { version: 4, sql: ['CREATE TABLE d (x)', 'CREATE TABLE d (x)'] },
          ],
        }),
      ),
    )
    expect((await failing).message).toMatch(/already exists/u)
    const userVersion = await Effect.runPromise(
      made.host.get({ ...db, sql: 'PRAGMA user_version' }),
    )
    // Version 3 stayed applied; version 4 left nothing behind, not even its first table.
    expect(userVersion).toEqual({ user_version: 3 })
    const tables = await Effect.runPromise(
      made.host.query({
        ...db,
        sql: "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name",
      }),
    )
    expect(tables.map((row) => row.name)).toEqual(['a', 'b', 'c'])

    const duplicate = Effect.runPromise(
      Effect.flip(
        made.host.migrate({
          ...db,
          migrations: [
            { version: 5, sql: 'SELECT 1' },
            { version: 5, sql: 'SELECT 2' },
          ],
        }),
      ),
    )
    expect((await duplicate).message).toMatch(/listed twice/u)
    await made.closeAll()
  })

  it('keeps the version a migration set across a close and a new open', async () => {
    const made = await makeHost()
    const db = await opened(made, notes)
    await Effect.runPromise(
      made.host.migrate({ ...db, migrations: [{ version: 1, sql: 'CREATE TABLE a (x)' }] }),
    )
    await Effect.runPromise(made.host.close(db))
    const again = await opened(made, notes)
    expect(
      await Effect.runPromise(
        made.host.migrate({ ...again, migrations: [{ version: 1, sql: 'CREATE TABLE a (x)' }] }),
      ),
    ).toEqual({ currentVersion: 1, appliedVersions: [] })
    await made.closeAll()
  })

  it('rolls a whole transaction back when one statement fails', async () => {
    const made = await makeHost()
    const db = await opened(made, notes)
    await Effect.runPromise(
      made.host.run({ ...db, sql: 'CREATE TABLE t (id INTEGER PRIMARY KEY)' }),
    )

    const failure = await Effect.runPromise(
      Effect.flip(
        made.host.transaction({
          ...db,
          statements: [
            { sql: 'INSERT INTO t (id) VALUES (?)', params: [1] },
            { sql: 'INSERT INTO t (id) VALUES (?)', params: [1] },
          ],
        }),
      ),
    )
    expect(failure.message).toMatch(/SQLITE_CONSTRAINT/u)
    expect(await Effect.runPromise(made.host.query({ ...db, sql: 'SELECT * FROM t' }))).toEqual([])

    const committed = await Effect.runPromise(
      made.host.transaction({
        ...db,
        statements: [
          { sql: 'INSERT INTO t (id) VALUES (?)', params: [7] },
          { sql: 'INSERT INTO t (id) VALUES (:id)', params: { id: 8 } },
        ],
      }),
    )
    expect(committed).toEqual([
      { changes: 1, lastInsertRowid: 7 },
      { changes: 1, lastInsertRowid: 8 },
    ])
    await made.closeAll()
  })

  it('binds and reads back every value kind, blobs as Uint8Array', async () => {
    const made = await makeHost()
    const db = await opened(made, notes)
    await Effect.runPromise(
      made.host.run({ ...db, sql: 'CREATE TABLE v (s TEXT, n REAL, b INTEGER, z, blob BLOB)' }),
    )
    const bytes = new Uint8Array([0, 1, 254, 255])
    // A view into a bigger buffer, so only its own bytes may be bound.
    const view = new Uint8Array(new Uint8Array([9, 9, 0, 1, 254, 255, 9]).buffer, 2, 4)
    await Effect.runPromise(
      made.host.run({
        ...db,
        sql: 'INSERT INTO v VALUES (:s, :n, :b, :z, :blob)',
        params: { s: 'héllo ☃', n: 1.5, b: true, z: null, blob: view },
      }),
    )

    const row = await Effect.runPromise(made.host.get({ ...db, sql: 'SELECT * FROM v' }))
    expect(row).toEqual({ s: 'héllo ☃', n: 1.5, b: 1, z: null, blob: bytes })
    expect(row?.blob).toBeInstanceOf(Uint8Array)
    expect(Buffer.isBuffer(row?.blob)).toBe(false)

    const big = await Effect.runPromise(
      made.host.get({ ...db, sql: 'SELECT 9007199254740993 AS big, 42 AS small' }),
    )
    expect(big).toEqual({ big: '9007199254740993', small: 42 })
    expect(
      await Effect.runPromise(made.host.get({ ...db, sql: 'SELECT * FROM v WHERE 0' })),
    ).toBeNull()
    await made.closeAll()
  })

  it.each([
    ['ATTACH', "ATTACH DATABASE '/tmp/elsewhere.sqlite' AS other"],
    ['detach', 'detach database other'],
    ['VACUUM INTO', "VACUUM INTO '/tmp/copy.sqlite'"],
    ['a temp directory pragma', "PRAGMA temp_store_directory = '/tmp'"],
    ['ATTACH after a comment', "/* hi */ -- x\nATTACH ':memory:' AS m"],
  ])('refuses %s: an extension database is never given a path', async (_label, sql) => {
    const made = await makeHost()
    const db = await opened(made, notes)
    const failure = await Effect.runPromise(Effect.flip(made.host.run({ ...db, sql })))
    expect(failure.message).toMatch(/not available/u)
    await made.closeAll()
  })

  it('does not mistake quoted text for a refused statement', async () => {
    const made = await makeHost()
    const db = await opened(made, notes)
    const row = await Effect.runPromise(
      made.host.get({ ...db, sql: 'SELECT \'attach me\' AS note, 1 AS "detach"' }),
    )
    expect(row).toEqual({ note: 'attach me', detach: 1 })
    await made.closeAll()
  })

  it('does not keep a transaction an extension opened with BEGIN', async () => {
    const made = await makeHost()
    const db = await opened(made, notes)
    await Effect.runPromise(made.host.run({ ...db, sql: 'CREATE TABLE t (x)' }))
    await Effect.runPromise(made.host.run({ ...db, sql: 'BEGIN' }))

    // A BEGIN that survived its call would make the next transaction fail.
    const results = await Effect.runPromise(
      made.host.transaction({ ...db, statements: [{ sql: 'INSERT INTO t VALUES (1)' }] }),
    )
    expect(results).toHaveLength(1)
    await made.closeAll()
  })
})
