import path from 'node:path'
import type Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'
import { temporaryTestDirectory } from '../../../test-support/temporary-test-directory'
import { migrateDatabase } from '../extension-sqlite-operations'

const VERSION_ONE = { version: 1, sql: 'CREATE TABLE IF NOT EXISTS a (x)' }
const VERSION_TWO = { version: 2, sql: 'CREATE TABLE b (x)' }

async function twoConnections() {
  const { default: Connection } = await import('better-sqlite3')
  const file = path.join(await temporaryTestDirectory('ow-ext-sqlite-race-'), 'race.sqlite')
  return { first: new Connection(file), second: new Connection(file) }
}

/**
 * `db` whose first `user_version` read lets `meanwhile` run before it answers: what another
 * process (the app and its Session Host each run an extension) does between the read and the write
 * lock.
 */
function racedAfterFirstRead(db: Database.Database, meanwhile: () => void) {
  let raced = false
  return new Proxy(db, {
    get(target, property, receiver) {
      const value: unknown = Reflect.get(target, property, receiver)
      if (property !== 'pragma' || typeof value !== 'function') return value
      return (source: string, options?: Database.PragmaOptions) => {
        const answer: unknown = target.pragma(source, options)
        if (!raced && source === 'user_version') {
          raced = true
          meanwhile()
        }
        return answer
      }
    },
  })
}

/** `db` whose `count`th transaction lets `meanwhile` run first: another process between versions. */
function racedBeforeTransaction(db: Database.Database, count: number, meanwhile: () => void) {
  let started = 0
  return new Proxy(db, {
    get(target, property, receiver) {
      const value: unknown = Reflect.get(target, property, receiver)
      if (property !== 'transaction' || typeof value !== 'function') return value
      return (body: () => unknown) => {
        started += 1
        if (started === count) meanwhile()
        return target.transaction(body)
      }
    },
  })
}

describe('migrating an extension database another process migrates at the same time', () => {
  it('never sets back a version another process reached after the first read', async () => {
    const { first, second } = await twoConnections()
    const raced = racedAfterFirstRead(first, () => {
      migrateDatabase(second, [VERSION_ONE, VERSION_TWO])
    })

    const result = migrateDatabase(raced, [VERSION_ONE])

    expect(result).toEqual({ currentVersion: 2, appliedVersions: [] })
    expect(first.pragma('user_version', { simple: true })).toBe(2)
    const tables = first
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
      .all()
    expect(tables).toEqual([{ name: 'a' }, { name: 'b' }])
    first.close()
    second.close()
  })

  it('applies only the versions the other process has not reached', async () => {
    const { first, second } = await twoConnections()
    const raced = racedAfterFirstRead(first, () => {
      migrateDatabase(second, [VERSION_ONE])
    })

    const result = migrateDatabase(raced, [VERSION_ONE, VERSION_TWO])

    expect(result).toEqual({ currentVersion: 2, appliedVersions: [2] })
    expect(second.pragma('user_version', { simple: true })).toBe(2)
    first.close()
    second.close()
  })

  it('skips the versions another process applied between two of this run', async () => {
    const { first, second } = await twoConnections()
    const three = { version: 3, sql: 'CREATE TABLE c (x)' }
    const raced = racedBeforeTransaction(first, 2, () => {
      migrateDatabase(second, [VERSION_ONE, VERSION_TWO, three])
    })

    const result = migrateDatabase(raced, [VERSION_ONE, VERSION_TWO, three])

    expect(result).toEqual({ currentVersion: 3, appliedVersions: [1] })
    expect(first.pragma('user_version', { simple: true })).toBe(3)
    first.close()
    second.close()
  })

  it('applies a later version past a gap the other process reached', async () => {
    const { first, second } = await twoConnections()
    const three = { version: 3, sql: 'CREATE TABLE c (x)' }
    const five = { version: 5, sql: 'CREATE TABLE e (x)' }
    const raced = racedAfterFirstRead(first, () => {
      migrateDatabase(second, [VERSION_ONE, three])
    })

    const result = migrateDatabase(raced, [VERSION_ONE, three, five])

    expect(result).toEqual({ currentVersion: 5, appliedVersions: [5] })
    expect(second.pragma('user_version', { simple: true })).toBe(5)
    first.close()
    second.close()
  })
})
