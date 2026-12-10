import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { makeSqliteTerminalOwnershipJournal } from '../../adapters/sqlite-terminal-ownership-journal'
import { runMigrations } from '../database-migration-runner'
import { APP_MIGRATIONS } from '../database-migrations'
import { DESKTOP_FENCE_MIGRATION } from '../desktop-fence-migration'
import { SESSION_HOST_SUPPORTED_MAX_MIGRATION_ID } from '../session-host-schema-identity'
import { TERMINAL_OWNERSHIP_MIGRATION } from '../terminal-ownership-migration'
import { WORKSPACE_KIND_SETTING_MIGRATION } from '../workspace-kind-setting-migration'
import { applyMigrations, withMigrationDatabase } from './database-migrations.test-harness'

let tmpRoot = ''

beforeEach(async () => {
  tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'ow-terminal-ownership-'))
})

afterEach(async () => {
  await fs.rm(tmpRoot, { recursive: true, force: true })
})

const root = (ownerKey: string, workingPath: string, pid = 100) => ({
  ownerKey,
  terminalId: 'main',
  workingPath,
  pid,
  processIdentity: `${String(pid)}@start`,
})

describe('terminal ownership migration', () => {
  it('keeps id 95 and directly precedes the default Workspace kind setting copy', () => {
    expect(TERMINAL_OWNERSHIP_MIGRATION.id).toBe(95)
    expect(APP_MIGRATIONS.indexOf(WORKSPACE_KIND_SETTING_MIGRATION)).toBe(
      APP_MIGRATIONS.indexOf(TERMINAL_OWNERSHIP_MIGRATION) + 1,
    )
    expect(SESSION_HOST_SUPPORTED_MAX_MIGRATION_ID).toBeGreaterThan(TERMINAL_OWNERSHIP_MIGRATION.id)
  })

  it('reads an older desktop app that quit without its receipt as legacy terminals in doubt', async () => {
    const inDoubt = await withMigrationDatabase(tmpRoot, (sql) =>
      Effect.gen(function* () {
        yield* runMigrations([DESKTOP_FENCE_MIGRATION])
        yield* sql`INSERT INTO desktop_native_owner (singleton, gui_instance_id, host_instance_id, state)
          VALUES (1, ${'gui-old'}, ${'host-old'}, ${'active'})`
        yield* runMigrations([TERMINAL_OWNERSHIP_MIGRATION])
        const journal = makeSqliteTerminalOwnershipJournal({
          sql,
          hostInstanceId: () => 'host-new',
          processId: 1,
        })
        const before = yield* journal.readInDoubt()
        yield* journal.recover()
        return { before, after: yield* journal.readInDoubt() }
      }),
    )

    expect(inDoubt.before).toEqual({ ownerKeys: [], workingPaths: [], legacy: true })
    expect(inDoubt.after).toBeNull()
  })

  it('records nothing in doubt when the older desktop app closed cleanly', async () => {
    const inDoubt = await withMigrationDatabase(tmpRoot, (sql) =>
      Effect.gen(function* () {
        yield* runMigrations([DESKTOP_FENCE_MIGRATION])
        yield* sql`INSERT INTO desktop_native_owner (singleton, gui_instance_id, host_instance_id, state)
          VALUES (1, ${'gui-old'}, ${'host-old'}, ${'closed'})`
        yield* runMigrations([TERMINAL_OWNERSHIP_MIGRATION])
        return yield* makeSqliteTerminalOwnershipJournal({
          sql,
          hostInstanceId: () => 'host-new',
          processId: 1,
        }).readInDoubt()
      }),
    )

    expect(inDoubt).toBeNull()
  })
})

describe('the SQLite terminal ownership journal', () => {
  it('leaves terminals in doubt only when a Host stopped without closing them', async () => {
    const result = await withMigrationDatabase(tmpRoot, (sql) =>
      Effect.gen(function* () {
        yield* applyMigrations(sql, TERMINAL_OWNERSHIP_MIGRATION.id)
        const journalOf = (hostInstanceId: string) =>
          makeSqliteTerminalOwnershipJournal({
            sql,
            hostInstanceId: () => hostInstanceId,
            processId: 7,
          })
        const clean = journalOf('host-clean')
        yield* clean.record([root('session-a', '/repo/a')])
        yield* clean.record([])
        const crashed = journalOf('host-crashed')
        yield* crashed.record([root('session-b', '/repo/b'), root('session-c', '/repo/c', 101)])
        // The running Host never counts its own terminals as in doubt.
        const ownView = yield* crashed.readInDoubt()
        const next = journalOf('host-next')
        const inDoubt = yield* next.readInDoubt()
        yield* next.recover()
        return { ownView, inDoubt, recovered: yield* next.readInDoubt() }
      }),
    )

    expect(result.ownView).toBeNull()
    expect(result.inDoubt).toEqual({
      ownerKeys: ['session-b', 'session-c'],
      workingPaths: ['/repo/b', '/repo/c'],
      legacy: false,
    })
    expect(result.recovered).toBeNull()
  })

  it('replaces the roots it recorded, so a closed terminal leaves no row', async () => {
    const inDoubt = await withMigrationDatabase(tmpRoot, (sql) =>
      Effect.gen(function* () {
        yield* applyMigrations(sql, TERMINAL_OWNERSHIP_MIGRATION.id)
        const host = makeSqliteTerminalOwnershipJournal({
          sql,
          hostInstanceId: () => 'host-one',
          processId: 7,
        })
        yield* host.record([root('session-a', '/repo/a'), root('session-b', '/repo/b', 101)])
        yield* host.record([root('session-b', '/repo/b', 101)])
        return yield* makeSqliteTerminalOwnershipJournal({
          sql,
          hostInstanceId: () => 'host-two',
          processId: 8,
        }).readInDoubt()
      }),
    )

    expect(inDoubt).toEqual({ ownerKeys: ['session-b'], workingPaths: ['/repo/b'], legacy: false })
  })

  it('forgets earlier Hosts that closed their terminals, keeping those that did not', async () => {
    const instances = await withMigrationDatabase(tmpRoot, (sql) =>
      Effect.gen(function* () {
        yield* applyMigrations(sql, TERMINAL_OWNERSHIP_MIGRATION.id)
        const journalOf = (hostInstanceId: string) =>
          makeSqliteTerminalOwnershipJournal({
            sql,
            hostInstanceId: () => hostInstanceId,
            processId: 7,
          })
        for (const instance of ['host-1', 'host-2', 'host-3']) {
          yield* journalOf(instance).record([root('session-a', '/repo/a')])
          yield* journalOf(instance).record([])
        }
        yield* journalOf('host-crashed').record([root('session-b', '/repo/b')])
        yield* journalOf('host-next').record([])
        const rows = yield* sql<{ readonly host_instance_id: string }>`SELECT host_instance_id
          FROM terminal_ownership ORDER BY host_instance_id`
        return rows.map((row) => row.host_instance_id)
      }),
    )

    expect(instances).toEqual(['host-crashed', 'host-next'])
  })
})
