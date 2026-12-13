import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import * as SqliteClient from '../../services/sqlite-client'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as ManagedRuntime from 'effect/ManagedRuntime'
import * as SqlClient from 'effect/sql/SqlClient'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TerminalService } from '../../ports/terminal-service'
import { makeHostTerminalsLive } from '../../runtime-desktop-services'
import { runMigrations } from '../../services/database-migration-runner'
import { startLocalSessionHost } from '../local-session-host-runtime'

const paths = vi.hoisted(() => ({ userData: '' }))

vi.mock('../../desktop-shell/app-paths', () => ({
  appPaths: { userData: () => paths.userData },
}))

let root = ''

beforeEach(async () => {
  root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'ow-host-stop-journal-')))
  paths.userData = root
})

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true })
})

function databaseLayer() {
  const sqlite = SqliteClient.layer({ filename: path.join(root, 'host.sqlite') })
  const migrated = Layer.effectDiscard(runMigrations()).pipe(Layer.provide(sqlite))
  return Layer.merge(sqlite, migrated)
}

async function readOwnership() {
  const runtime = ManagedRuntime.make(databaseLayer())
  try {
    return await runtime.runPromise(
      Effect.flatMap(
        SqlClient.SqlClient,
        (sql) =>
          sql<{
            readonly kind: string
            readonly closed_at: number | null
          }>`SELECT kind, closed_at FROM terminal_ownership WHERE kind = ${'host'}`,
      ),
    )
  } finally {
    await runtime.dispose()
  }
}

/**
 * A Host with a running shell, stopped as `session-host-cli-entry.ts` stops it: the Host runtime
 * stops (sockets, owned services, then its event runtime), and only then the app runtime disposes
 * its layers. The terminal journal must record the clean close in that order.
 */
async function hostWithShell() {
  const host = await startLocalSessionHost({
    endpoint: path.join(root, 'host.sock'),
    databasePath: path.join(root, 'host.sqlite'),
    idleGracePeriodMs: 60_000,
    authenticate: async () => ({ callerId: 'gui:local-user' }),
    dispatch: async () => ({}),
  })
  const app = ManagedRuntime.make(makeHostTerminalsLive(databaseLayer()))
  await app.runPromise(
    Effect.flatMap(TerminalService, (terminals) =>
      terminals.open({
        ownerKey: 'session-1',
        terminalId: 'main',
        cwd: root,
        cols: 80,
        rows: 24,
        env: { SHELL: '/bin/sh', ENV: '' },
      }),
    ),
  )
  const deadline = Date.now() + 10_000
  while ((await readOwnership())[0]?.closed_at !== null) {
    if (Date.now() > deadline) throw new Error('The journal never recorded the open shell.')
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  return { host, app }
}

describe('the terminal journal across a real Host stop', () => {
  it('records the clean close when the Host is stopped', async () => {
    const { host, app } = await hostWithShell()

    await host.stop()
    await app.dispose()

    const rows = await readOwnership()
    expect(rows).toHaveLength(1)
    expect(rows[0]?.closed_at).toEqual(expect.any(Number))
  }, 30_000)

  it.each(['stop', 'upgrade'] as const)(
    'records the clean close when a %s drain ends',
    async (reason) => {
      const { host, app } = await hostWithShell()

      host.liveness.requestDrain(reason)
      await host.waitUntilStopped()
      await app.dispose()

      expect((await readOwnership())[0]?.closed_at).toEqual(expect.any(Number))
    },
    30_000,
  )
})
