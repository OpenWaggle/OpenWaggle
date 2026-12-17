import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { SessionId } from '@shared/types/brand'
import { fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import type * as SqlClient from 'effect/sql/SqlClient'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeSqliteTerminalOwnershipJournal } from '../../adapters/sqlite-terminal-ownership-journal'
import { makeNodePtyTerminalService } from '../../adapters/terminal/node-pty-terminal-service-core'
import { makeTerminalJournalWriter } from '../../adapters/terminal/terminal-ownership-roots'
import { makeRecordingSink } from '../../adapters/terminal/__tests__/terminal-recording-sink'
import {
  TerminalOwnershipJournal,
  type TerminalOwnershipJournalShape,
} from '../../ports/terminal-ownership-journal'
import { WorkspaceFileService } from '../../ports/workspace-file-service'
import { WorkspaceProjectAuthorization } from '../../ports/workspace-project-authorization'
import {
  applyMigrations,
  withMigrationDatabase,
} from '../../services/__tests__/database-migrations.test-harness'
import { TERMINAL_OWNERSHIP_MIGRATION } from '../../services/terminal-ownership-migration'
import { dispatchHostMachineRequest } from '../host-ui-machine-work-dispatcher'
import { removeHostUiWorktree } from '../host-ui-worktree-operation'
import { withSessionDesktopRemoval } from '../session-desktop-removal'
import { TerminalsInDoubtError } from '../terminals-in-doubt'
import {
  mocks,
  operationLayer,
  workspaceRepository,
} from './host-ui-worktree-operation-test-harness'
import { NoopTerminalEventSinkLayer } from './terminal-service-test-layer'

vi.mock('../../services/git-status-cache', () => ({ invalidateGitStatusCache: vi.fn() }))

const SESSION = SessionId('session-in-doubt')
const SHELL_ENV = { SHELL: '/bin/sh', ENV: '', PS1: '$ ' }

let root = ''
let worktree = ''

beforeEach(async () => {
  root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'ow-in-doubt-chain-')))
  worktree = path.join(root, 'project', '.openwaggle', 'worktrees', 'feature')
  await fs.mkdir(worktree, { recursive: true })
  mocks.remove.mockReset().mockResolvedValue({ ok: true, path: worktree, message: 'Removed.' })
  mocks.validateRemoval.mockReset().mockResolvedValue({ ok: true, message: 'Removable.' })
  mocks.admitRemoval.mockReset()
  mocks.finalizeRemoval.mockReset()
})

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true })
})

async function until(check: () => Promise<boolean>, label: string, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${label}`)
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
}

function rootRows(sql: SqlClient.SqlClient) {
  return Effect.runPromise(
    sql<{ readonly terminal_id: string; readonly root_pid: number }>`SELECT terminal_id, root_pid
      FROM terminal_roots WHERE host_instance_id = ${'host-a'} ORDER BY terminal_id`,
  )
}

function closedAt(sql: SqlClient.SqlClient) {
  return Effect.runPromise(
    sql<{ readonly closed_at: number | null }>`SELECT closed_at FROM terminal_ownership
      WHERE host_instance_id = ${'host-a'}`,
  ).then((rows) => rows[0]?.closed_at ?? null)
}

/** The next Host: its own terminals are none, and the journal is the stopped Host's record. */
function secondHost(journal: TerminalOwnershipJournalShape) {
  return Layer.mergeAll(
    operationLayer(workspaceRepository({ admission: 'reserved' })),
    Layer.succeed(TerminalOwnershipJournal, journal),
    NoopTerminalEventSinkLayer,
    Layer.succeed(WorkspaceFileService, fromPartial({})),
    Layer.succeed(WorkspaceProjectAuthorization, fromPartial({})),
  )
}

function machine(channel: string, layer: ReturnType<typeof secondHost>) {
  return Effect.runPromise(
    dispatchHostMachineRequest({
      caller: { callerId: 'gui:local-user' },
      channel,
      args: [],
      context: { connection: fromPartial({ connectionId: 'app' }), negotiatedRevision: 35 },
    }).pipe(Effect.provide(layer)),
  ).then(({ result }) => (result.kind === 'value' ? result.value : undefined))
}

describe('terminals a stopped Session Host left running', () => {
  it('are journaled by the PTY service, refuse their removals on the next Host, and recover', async () => {
    await withMigrationDatabase(root, (sql) =>
      Effect.gen(function* () {
        yield* applyMigrations(sql, TERMINAL_OWNERSHIP_MIGRATION.id)
        const journalOf = (instance: string) =>
          makeSqliteTerminalOwnershipJournal({ sql, hostInstanceId: () => instance, processId: 1 })
        yield* Effect.promise(async () => {
          const writer = makeTerminalJournalWriter(journalOf('host-a'))
          const { sink } = makeRecordingSink()
          const hostA = makeNodePtyTerminalService(sink, {
            logsDir: path.join(root, 'logs'),
            appVersion: '0.0.0-test',
            onRootsChanged: writer.write,
          })
          const input = {
            ownerKey: SESSION,
            terminalId: 'main',
            cwd: worktree,
            cols: 80,
            rows: 24,
            env: SHELL_ENV,
          }
          try {
            // A spawn records its root.
            await Effect.runPromise(hostA.open(input))
            await until(async () => (await rootRows(sql)).length === 1, 'the first root')
            const [first] = await rootRows(sql)
            expect(await closedAt(sql)).toBeNull()

            // A restart replaces the row with the new shell. It answers before the new shell's spawn
            // settles, so the journal can still be empty then: wait for the new root itself.
            await Effect.runPromise(hostA.restart(input))
            await until(async () => {
              const rows = await rootRows(sql)
              return rows.length > 0 && rows[0]?.root_pid !== first?.root_pid
            }, 'the restarted root')
            expect(await rootRows(sql)).toHaveLength(1)

            // A clean close-all closes the journal: nothing is in doubt for the next Host.
            await Effect.runPromise(hostA.closeAll())
            await writer.drain()
            expect(await rootRows(sql)).toEqual([])
            expect(await closedAt(sql)).not.toBeNull()
            await expect(Effect.runPromise(journalOf('host-b').readInDoubt())).resolves.toBeNull()

            // A shell again, then Host A stops without closing it.
            await Effect.runPromise(hostA.open(input))
            await until(async () => (await rootRows(sql)).length === 1, 'the reopened root')
            await writer.drain()

            const layer = secondHost(journalOf('host-b'))
            await expect(machine('terminal:read-in-doubt', layer)).resolves.toEqual({
              ownerKeys: [SESSION],
              workingPaths: [worktree],
              legacy: false,
            })
            const archive = vi.fn(() => 'archived')
            await expect(
              Effect.runPromise(
                withSessionDesktopRemoval(SESSION, Effect.sync(archive)).pipe(
                  Effect.provide(layer),
                ),
              ),
            ).rejects.toBeInstanceOf(TerminalsInDoubtError)
            expect(archive).not.toHaveBeenCalled()
            await expect(
              Effect.runPromise(
                removeHostUiWorktree(path.join(root, 'project'), { path: worktree }).pipe(
                  Effect.provide(layer),
                ),
              ),
            ).rejects.toBeInstanceOf(TerminalsInDoubtError)
            expect(mocks.remove).not.toHaveBeenCalled()

            // The person attests that nothing from those terminals still runs.
            await machine('terminal:recover-in-doubt', layer)
            await expect(machine('terminal:read-in-doubt', layer)).resolves.toBeNull()
            await expect(
              Effect.runPromise(
                withSessionDesktopRemoval(SESSION, Effect.sync(archive)).pipe(
                  Effect.provide(layer),
                ),
              ),
            ).resolves.toBe('archived')
            await expect(
              Effect.runPromise(
                removeHostUiWorktree(path.join(root, 'project'), { path: worktree }).pipe(
                  Effect.provide(layer),
                ),
              ),
            ).resolves.toMatchObject({ ok: true })
          } finally {
            await Effect.runPromise(hostA.closeAll()).catch(() => undefined)
            await hostA.dispose()
            await writer.drain()
          }
        })
      }),
    )
  }, 60_000)
})
