import path from 'node:path'
import * as SqlClient from 'effect/sql/SqlClient'
import { SessionId } from '@shared/types/brand'
import { SESSION_CONTROL_CONTRACT_VERSION } from '@shared/types/session-control'
import { fromAny, fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { seedHiveWorker } from '../../../adapters/__tests__/hive-worker-cleanup-fixture'
import { SessionRepository } from '../../../ports/session-repository'
import { hiveSubtreeEffect } from '../hive-subtree'
import { organizeSession } from '../../../application/session-organization-service'
import {
  archived,
  hiveHostLayer,
  useHiveHostTestContext,
} from '../../../application/__tests__/hive-worker-cleanup-host.test-harness'

/**
 * The Hive subtree read and the desktop app's Archive, Unarchive and Delete built on it, which take
 * every Worker under a Session along (the bug: archiving or deleting a Queen left its Workers
 * behind). Archives run through the real
 * Session organization service and SQLite store; deletion, which needs the whole desktop runtime,
 * only records the order the Host is asked in.
 */

const { dispatchLocalSessionCommandMock } = vi.hoisted(() => ({
  dispatchLocalSessionCommandMock: vi.fn(),
}))

vi.mock('../../../application/local-session-command-dispatcher', () => ({
  dispatchLocalSessionCommand: dispatchLocalSessionCommandMock,
}))
vi.mock('../../../agent/session-cleanup', () => ({ cleanupSessionRun: vi.fn() }))
vi.mock('../../../utils/stream-bridge', () => ({
  clearAgentPhase: vi.fn(),
  clearStreamBuffer: vi.fn(),
  emitRunCompleted: vi.fn(),
}))

const { archiveSessionWithHive, deleteSessionWithHive, unarchiveSessionWithHive } =
  await import('../../../application/host-ui-hive-removal-operations')
const { deleteArchivedSessions } =
  await import('../../../application/host-ui-archived-items-operations')

const QUEEN = SessionId('queen')

/** Commands in the order the Host received them: `archive:worker`, `delete:queen`, … */
let hostCommands: string[] = []
let refusedDeletions = new Set<string>()

function routeCommandsToHost() {
  dispatchLocalSessionCommandMock.mockImplementation((input) => {
    const { payload } = input
    if (payload.contract === 'session-control-v2') {
      const { command } = payload.request
      hostCommands.push(`${String(command.operation)}:${String(command.sessionId)}`)
      return organizeSession({ callerId: input.caller.callerId, request: payload.request }).pipe(
        Effect.map((response) => ({ contract: 'session-control-v2', response })),
      )
    }
    const { command } = payload.request
    hostCommands.push(`${String(command.operation)}:${String(command.sessionId)}`)
    return refusedDeletions.has(command.sessionId)
      ? Effect.fail(
          new Error('Session deletion was refused because fork fork-1 still depends on it.'),
        )
      : Effect.succeed({
          contract: 'local-ui-v1',
          response: { requestId: payload.request.requestId, effect: 'session-deleted' },
        })
  })
}

/** A Queen with Workers `worker-a` and `worker-b`, and `grandchild` under `worker-a`. */
function seedHive(sql: SqlClient.SqlClient) {
  return Effect.gen(function* () {
    yield* seedHiveWorker(sql, { workerId: 'worker-a', state: 'ready_for_review' })
    yield* seedHiveWorker(sql, { workerId: 'worker-b', state: 'working', seedParent: false })
    yield* seedHiveWorker(sql, {
      workerId: 'grandchild',
      parentId: 'worker-a',
      state: 'ready_for_review',
      seedParent: false,
    })
  })
}

/** The user archiving one Session on its own, from its own menu. */
function archiveAlone(sessionId: string) {
  return organizeSession({
    callerId: 'gui:local-user',
    request: {
      contractVersion: SESSION_CONTROL_CONTRACT_VERSION,
      requestId: `archive-${sessionId}`,
      idempotencyKey: `archive-${sessionId}`,
      command: { operation: 'archive', sessionId },
    },
  })
}

function archiveStates(sql: SqlClient.SqlClient) {
  return Effect.gen(function* () {
    const states: Record<string, boolean> = {}
    for (const id of ['queen', 'worker-a', 'worker-b', 'grandchild']) {
      states[id] = yield* archived(sql, id)
    }
    return states
  })
}

describe('Archiving and deleting a Session with the Hive under it', () => {
  const host = useHiveHostTestContext('openwaggle-hive-removal-')

  beforeEach(() => {
    hostCommands = []
    refusedDeletions = new Set()
    routeCommandsToHost()
  })

  /**
   * Runs `body` against a seeded Hive. Every Host command goes through the dispatcher mock, so
   * the desktop services the real dispatcher would need are never reached.
   */
  function runInHive<A, E, R>(
    name: string,
    body: (sql: SqlClient.SqlClient) => Effect.Effect<A, E, R>,
  ) {
    const scenario = Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      yield* seedHive(sql)
      const repository = SessionRepository.of(
        fromPartial({
          listHiveSubtree: (sessionId: SessionId) =>
            hiveSubtreeEffect(sessionId).pipe(
              Effect.provideService(SqlClient.SqlClient, sql),
              Effect.orDie,
            ),
        }),
      )
      return yield* body(sql).pipe(Effect.provideService(SessionRepository, repository))
    })
    const provided = scenario.pipe(
      Effect.provide(hiveHostLayer(path.join(host.temporaryRoot, `${name}.sqlite`))),
    )
    return Effect.runPromise(fromAny<Effect.Effect<A, unknown>, typeof provided>(provided))
  }

  it('archives every Worker under a Queen, parents first, and restores them with her', async () => {
    const result = await runInHive('archive', (sql) =>
      Effect.gen(function* () {
        yield* archiveSessionWithHive(QUEEN)
        const afterArchive = yield* archiveStates(sql)
        const archiveOrder = [...hostCommands]
        yield* unarchiveSessionWithHive(QUEEN)
        return { afterArchive, archiveOrder, afterRestore: yield* archiveStates(sql) }
      }),
    )

    expect(result.afterArchive).toEqual({
      queen: true,
      'worker-a': true,
      'worker-b': true,
      grandchild: true,
    })
    expect(result.archiveOrder).toEqual([
      'archive:queen',
      'archive:worker-a',
      'archive:worker-b',
      'archive:grandchild',
    ])
    expect(result.afterRestore).toEqual({
      queen: false,
      'worker-a': false,
      'worker-b': false,
      grandchild: false,
    })
  })

  it('keeps Workers archived on their own archived when the Queen comes back, with theirs', async () => {
    const result = await runInHive('restore-own-archives', (sql) =>
      Effect.gen(function* () {
        yield* archiveAlone('worker-a')
        hostCommands = []
        yield* archiveSessionWithHive(QUEEN)
        const archivedWithQueen = [...hostCommands]
        yield* unarchiveSessionWithHive(QUEEN)
        return { archivedWithQueen, afterRestore: yield* archiveStates(sql) }
      }),
    )

    // worker-a was already archived, so the Queen's archive leaves it alone but takes its Worker.
    expect(result.archivedWithQueen).toEqual([
      'archive:queen',
      'archive:worker-b',
      'archive:grandchild',
    ])
    // grandchild stays archived too: its parent is still archived, so it would show orphaned.
    expect(result.afterRestore).toEqual({
      queen: false,
      'worker-a': true,
      'worker-b': false,
      grandchild: true,
    })
  })

  it('stops the whole Hive, then deletes Workers before their parents and the Queen last', async () => {
    const result = await runInHive('delete', (sql) =>
      Effect.gen(function* () {
        const deleted = yield* deleteSessionWithHive(QUEEN, {})
        return { deleted, states: yield* archiveStates(sql) }
      }),
    )

    expect(hostCommands).toEqual([
      'archive:queen',
      'archive:worker-a',
      'archive:worker-b',
      'archive:grandchild',
      'delete:grandchild',
      'delete:worker-a',
      'delete:worker-b',
      'delete:queen',
    ])
    expect(result.deleted).toEqual(['grandchild', 'worker-a', 'worker-b', 'queen'])
  })

  it('keeps the Queen when one of her Workers cannot be deleted', async () => {
    refusedDeletions = new Set(['worker-b'])

    await expect(
      runInHive('delete-refused', () => deleteSessionWithHive(QUEEN, {})),
    ).rejects.toThrow(
      '1 Worker of the 3 under this session could not be deleted, so the session was kept. Session deletion was refused because fork fork-1 still depends on it.',
    )
    expect(hostCommands).not.toContain('delete:queen')
    expect(hostCommands).toContain('delete:grandchild')
  })

  it('leaves a project removal to delete Sessions one at a time, leaves first', async () => {
    await runInHive('project-removal', () =>
      deleteSessionWithHive(QUEEN, { removingProject: true }),
    )

    expect(hostCommands).toEqual(['delete:queen'])
  })

  it('deletes an archived Queen from Archived items with her Workers, reporting each once', async () => {
    const result = await runInHive('archived-items', () =>
      Effect.gen(function* () {
        yield* archiveSessionWithHive(QUEEN)
        hostCommands = []
        return yield* deleteArchivedSessions([[QUEEN, SessionId('worker-a')]]).pipe(
          Effect.provideService(
            SessionRepository,
            SessionRepository.of(
              fromPartial({
                ...(yield* SessionRepository),
                readArchivedItemStates: () =>
                  Effect.succeed(
                    new Map([
                      ['session:queen', 1],
                      ['session:worker-a', 1],
                    ]),
                  ),
              }),
            ),
          ),
        )
      }),
    )

    // Settings deletes only archived Sessions, so nothing is archived again first.
    expect(hostCommands).toEqual([
      'delete:grandchild',
      'delete:worker-a',
      'delete:worker-b',
      'delete:queen',
    ])
    expect(result).toEqual({
      deleted: ['worker-a', 'queen'],
      skipped: [],
      missing: [],
      failed: [],
    })
  })
})
