import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { DesktopServiceRequest } from '@shared/types/desktop-service'
import * as Effect from 'effect/Effect'
import type * as SqlClient from 'effect/sql/SqlClient'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { SqliteDesktopFenceRepositoryLive } from '../../adapters/sqlite-desktop-fence-repository'
import { SqliteDesktopOwnerRepositoryLive } from '../../adapters/sqlite-desktop-owner-repository'
import { makeSqliteTerminalOwnershipJournal } from '../../adapters/sqlite-terminal-ownership-journal'
import { makeDesktopServiceBroker } from '../../application/desktop-service-broker'
import { DesktopFenceRepository } from '../../ports/desktop-fence-repository'
import { DesktopOwnerRepository } from '../../ports/desktop-owner-repository'
import {
  SESSION_HOST_SUPPORTED_MAX_MIGRATION_ID,
  SESSION_PROJECT_MOVE_MIGRATION_ID,
} from '../session-host-schema-identity'
import { applyMigrations, withMigrationDatabase } from './database-migrations.test-harness'

/**
 * An update from v1.0.0-beta.52 (ADR 0079): its database stops at migration 94 and its desktop
 * window owned the terminals. The desktop broker, its owner repository and the command queue are
 * unchanged since that tag, v1.0.0-beta.53 included, so the receipt written here is the one
 * beta.52 and beta.53 write.
 */
const BETA52_LAST_MIGRATION_ID = SESSION_PROJECT_MOVE_MIGRATION_ID
const OLD_HOST = 'host-beta52'
const OLD_WINDOW = 'window-beta52'

let tmpRoot = ''

beforeEach(async () => {
  tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'ow-beta52-upgrade-'))
})

afterEach(async () => {
  await fs.rm(tmpRoot, { recursive: true, force: true })
})

function makeBroker(hostInstanceId: string) {
  return Effect.gen(function* () {
    const fences = yield* DesktopFenceRepository
    const owners = yield* DesktopOwnerRepository
    return makeDesktopServiceBroker({
      getHostInstanceId: () => hostInstanceId,
      fences,
      owners,
      offlineExecute: () => Effect.fail(new Error('No offline desktop work in this test.')),
    })
  }).pipe(Effect.provide([SqliteDesktopFenceRepositoryLive, SqliteDesktopOwnerRepositoryLive]))
}

type Broker = Effect.Success<ReturnType<typeof makeBroker>>

function send(broker: Broker, request: DesktopServiceRequest) {
  return broker.handleGuiRequest(request)
}

/** What the beta.52 window does on attach: register, then accept commands. */
function attachWindow(broker: Broker) {
  return Effect.gen(function* () {
    const registered = yield* send(broker, { operation: 'register', guiInstanceId: OLD_WINDOW })
    if (registered.operation !== 'register') throw new Error('The beta.52 window was refused.')
    yield* send(broker, { operation: 'ready', leaseId: registered.leaseId, fenceTokens: [] })
    return registered.leaseId
  })
}

/** The beta.52 quit cleanup: drain, disconnect, then the receipt that its native work stopped. */
function quitWindowCleanly(broker: Broker, leaseId: string) {
  return Effect.gen(function* () {
    yield* send(broker, { operation: 'prepareDisconnect', leaseId })
    yield* send(broker, { operation: 'disconnect', leaseId })
    yield* send(broker, {
      operation: 'markClosed',
      guiInstanceId: OLD_WINDOW,
      hostInstanceId: OLD_HOST,
    })
  })
}

/** The updated Session Host's start: the new migrations, then both halves of the notice. */
function startUpdatedHost(sql: SqlClient.SqlClient) {
  return Effect.gen(function* () {
    yield* applyMigrations(sql, SESSION_HOST_SUPPORTED_MAX_MIGRATION_ID)
    const journal = makeSqliteTerminalOwnershipJournal({
      sql,
      hostInstanceId: () => 'host-updated',
      processId: 1,
    })
    const broker = yield* makeBroker('host-updated')
    const registered = yield* send(broker, {
      operation: 'register',
      guiInstanceId: 'window-updated',
    })
    return {
      terminalHalf: yield* journal.readInDoubt(),
      browserHalfPaused: registered.operation === 'quarantined',
    }
  })
}

function upgradeFromBeta52(
  oldLife: (broker: Broker, leaseId: string) => Effect.Effect<void, Error>,
) {
  return withMigrationDatabase(tmpRoot, (sql) =>
    Effect.gen(function* () {
      yield* applyMigrations(sql, BETA52_LAST_MIGRATION_ID)
      const oldHost = yield* makeBroker(OLD_HOST)
      yield* oldLife(oldHost, yield* attachWindow(oldHost))
      return yield* startUpdatedHost(sql)
    }),
  )
}

describe('updating from beta.52: the terminals of the old window', () => {
  it('shows no notice after the old window quit cleanly with no Run', async () => {
    const notice = await upgradeFromBeta52((oldHost, leaseId) =>
      Effect.gen(function* () {
        yield* quitWindowCleanly(oldHost, leaseId)
        oldHost.close()
      }),
    )

    expect(notice).toEqual({ terminalHalf: null, browserHalfPaused: false })
  })

  it('shows no notice after the old window quit cleanly while its Host still ran a Run', async () => {
    // The receipt is the window's own: it is written before the window stops its Host, and the
    // Run, which needs no desktop command, keeps the old Host alive only until the update drain.
    const notice = await upgradeFromBeta52((oldHost, leaseId) =>
      Effect.gen(function* () {
        yield* quitWindowCleanly(oldHost, leaseId)
        // The Run goes on with no window attached; then the update drains and stops this Host.
        const offline = yield* oldHost
          .execute({ service: 'browser', operation: 'inspectOwner', ownerKey: 'session-a' })
          .pipe(Effect.result)
        expect(offline).toMatchObject({
          failure: { message: 'No offline desktop work in this test.' },
        })
        oldHost.close()
      }),
    )

    expect(notice).toEqual({ terminalHalf: null, browserHalfPaused: false })
  })

  it('shows the notice after the old window crashed', async () => {
    const notice = await upgradeFromBeta52((oldHost) => Effect.sync(() => oldHost.close()))

    expect(notice).toEqual({
      terminalHalf: { ownerKeys: [], workingPaths: [], legacy: true },
      browserHalfPaused: true,
    })
  })

  it('cannot tell a window still open when its Host handed over from a crash', async () => {
    // Its shells may still run and its receipt can no longer reach a Host that knows its lease.
    const notice = await upgradeFromBeta52((oldHost, leaseId) =>
      Effect.gen(function* () {
        yield* send(oldHost, { operation: 'heartbeat', leaseId })
        oldHost.close()
      }),
    )

    expect(notice.terminalHalf).toEqual({ ownerKeys: [], workingPaths: [], legacy: true })
    expect(notice.browserHalfPaused).toBe(true)
  })
})
