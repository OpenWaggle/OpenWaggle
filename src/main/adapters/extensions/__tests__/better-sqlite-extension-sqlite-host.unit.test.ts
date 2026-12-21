import fs from 'node:fs'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import { describe, expect, it, vi } from 'vitest'
import type { ExtensionSqliteOwner } from '../../../ports/extension-sqlite-host'
import { MAX_OPEN_EXTENSION_DATABASES } from '../better-sqlite-extension-sqlite-host'
import { makeHost, notes, opened, other } from './extension-sqlite-test-support'

describe('Host-managed extension SQLite databases', () => {
  it('keeps each database owner-only under extension-data/<extension id>', async () => {
    const made = await makeHost()
    await opened(made, notes, 'Search-Index')
    const folder = path.join(made.root, 'notes-ext')
    const file = path.join(folder, 'search-index.sqlite')

    expect(fs.existsSync(file)).toBe(true)
    // POSIX modes only; Windows reports its own.
    if (process.platform !== 'win32') {
      expect(fs.statSync(file).mode & 0o777).toBe(0o600)
      expect(fs.statSync(folder).mode & 0o777).toBe(0o700)
      expect(fs.statSync(made.root).mode & 0o777).toBe(0o700)
    }
    await made.closeAll()
  })

  it('opens with WAL, enforced foreign keys and a 5 second busy timeout', async () => {
    const made = await makeHost()
    const db = await opened(made, notes)
    const pragma = (name: string) =>
      Effect.runPromise(made.host.get({ ...db, sql: `PRAGMA ${name}` }))

    expect(await pragma('journal_mode')).toEqual({ journal_mode: 'wal' })
    expect(await pragma('foreign_keys')).toEqual({ foreign_keys: 1 })
    expect(await pragma('busy_timeout')).toEqual({ timeout: 5000 })
    if (process.platform !== 'win32') {
      await Effect.runPromise(made.host.run({ ...db, sql: 'CREATE TABLE t (x)' }))
      const wal = path.join(made.root, 'notes-ext', 'main.sqlite-wal')
      expect(fs.statSync(wal).mode & 0o777).toBe(0o600)
    }
    await made.closeAll()
  })

  it('loads better-sqlite3 on the first open only', async () => {
    const loadDatabase = vi.fn(async () => (await import('better-sqlite3')).default)
    const made = await makeHost({ loadDatabase })
    expect(loadDatabase).not.toHaveBeenCalled()
    await opened(made, notes)
    await opened(made, notes, 'second')
    expect(loadDatabase).toHaveBeenCalledTimes(1)
    await made.closeAll()
  })

  it('returns the same handle for the same name, whatever its case', async () => {
    const made = await makeHost()
    const first = await opened(made, notes, 'Index')
    const second = await opened(made, notes, 'index')
    expect(second.databaseId).toBe(first.databaseId)
    await made.closeAll()
  })

  it('keeps a global and a project package of one id in separate files', async () => {
    const made = await makeHost()
    const globalDb = await opened(made, notes)
    const projectOwner: ExtensionSqliteOwner = {
      extensionId: 'notes-ext',
      packageScope: { kind: 'project', projectPath: '/work/app' },
    }
    const projectDb = await opened(made, projectOwner)
    await Effect.runPromise(made.host.run({ ...globalDb, sql: 'CREATE TABLE only_global (x)' }))

    const tables = await Effect.runPromise(
      made.host.query({ ...projectDb, sql: "SELECT name FROM sqlite_master WHERE type = 'table'" }),
    )
    expect(tables).toEqual([])
    const folders = fs.readdirSync(path.join(made.root, 'notes-ext'))
    expect(folders.filter((entry) => entry.startsWith('project-'))).toHaveLength(1)
    await made.closeAll()
  })

  it('refuses a handle that another extension holds', async () => {
    const made = await makeHost()
    const mine = await opened(made, notes)
    await Effect.runPromise(made.host.run({ ...mine, sql: 'CREATE TABLE secrets (v)' }))
    const theirs = await opened(made, other)

    const attempt = Effect.runPromise(
      Effect.flip(
        made.host.query({
          owner: other,
          databaseId: mine.databaseId,
          sql: 'SELECT * FROM secrets',
        }),
      ),
    )
    expect((await attempt).message).toMatch(/unknown or closed/u)
    expect(
      await Effect.runPromise(
        made.host.query({ ...theirs, sql: "SELECT name FROM sqlite_master WHERE type = 'table'" }),
      ),
    ).toEqual([])
    // Closing someone else's handle does nothing.
    await Effect.runPromise(made.host.close({ owner: other, databaseId: mine.databaseId }))
    expect(
      await Effect.runPromise(made.host.query({ ...mine, sql: 'SELECT * FROM secrets' })),
    ).toEqual([])
    await made.closeAll()
  })

  it('closes every database of a package and leaves the others open', async () => {
    const made = await makeHost()
    const first = await opened(made, notes, 'one')
    const second = await opened(made, notes, 'two')
    const unrelated = await opened(made, other)

    await Effect.runPromise(made.host.closeAllForOwner(notes))

    for (const closed of [first, second]) {
      const failure = await Effect.runPromise(
        Effect.flip(made.host.query({ ...closed, sql: 'SELECT 1' })),
      )
      expect(failure.message).toMatch(/unknown or closed/u)
    }
    expect(
      await Effect.runPromise(made.host.get({ ...unrelated, sql: 'SELECT 1 AS one' })),
    ).toEqual({
      one: 1,
    })
    // The file is released: the extension can open it again after it restarts.
    const reopened = await opened(made, notes, 'one')
    expect(reopened.databaseId).not.toBe(first.databaseId)
    await made.closeAll()
  })

  it('caps the databases one extension keeps open', async () => {
    const made = await makeHost()
    for (let index = 0; index < MAX_OPEN_EXTENSION_DATABASES; index += 1) {
      await opened(made, notes, `db${String(index)}`)
    }
    const refused = await Effect.runPromise(
      Effect.flip(made.host.open({ owner: notes, name: 'one-too-many' })),
    )
    expect(refused.message).toMatch(/at most 16/u)
    await opened(made, other)
    await made.closeAll()
  })
})
