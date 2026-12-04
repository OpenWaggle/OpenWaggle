import type * as SqlClient from 'effect/sql/SqlClient'
import { describe, expect, it, vi } from 'vitest'
import * as Effect from 'effect/Effect'
import * as Result from 'effect/Result'
import {
  archiveStates,
  organizeAlone,
  QUEEN,
  useHiveRemovalHost,
} from './hive-subtree-removal.test-support'

/**
 * The Hive subtree read and the desktop app's Archive, Unarchive and Delete built on it, which take
 * every Worker under a Session along (the bug: archiving or deleting a Queen left its Workers
 * behind).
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

/** `workerId` finished its task: its Delegation waits for review. */
function settle(sql: SqlClient.SqlClient, workerId: string) {
  return sql`
    UPDATE delegation_contracts SET state = ${'ready_for_review'} WHERE child_session_id = ${workerId}
  `
}

/** `sessionId`'s Run is still going. */
function running(sql: SqlClient.SqlClient, sessionId: string) {
  return sql`UPDATE session_runs SET status = ${'active'} WHERE session_id = ${sessionId}`
}

describe('Archiving and deleting a Session with the Hive under it', () => {
  const { log, runInHive } = useHiveRemovalHost(
    'openwaggle-hive-removal-',
    dispatchLocalSessionCommandMock,
  )

  it('archives every Worker under a Queen, parents first, and restores them with her', async () => {
    const result = await runInHive('archive', (sql) =>
      Effect.gen(function* () {
        yield* archiveSessionWithHive(QUEEN)
        const afterArchive = yield* archiveStates(sql)
        const archiveOrder = [...log.commands]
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
        yield* organizeAlone('archive', 'worker-a')
        log.commands = []
        yield* archiveSessionWithHive(QUEEN)
        const archivedWithQueen = [...log.commands]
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

    expect(log.commands).toEqual([
      'archive:queen',
      'archive:worker-a',
      'archive:worker-b',
      'archive:grandchild',
      'delete:grandchild',
      'delete:worker-a',
      'delete:worker-b',
      'delete:queen',
    ])
    expect(result.deleted).toEqual({
      sessionIds: ['grandchild', 'worker-a', 'worker-b', 'queen'],
      keptChatFolders: [],
    })
  })

  it('reports each Chat folder a Session in the Hive kept instead of moving it to the Trash', async () => {
    log.keptChatFolders.set('worker-b', '/chats/worker-b')
    log.keptChatFolders.set('queen', '/chats/queen')

    const result = await runInHive('delete-kept-folders', () => deleteSessionWithHive(QUEEN, {}))

    expect(result.keptChatFolders).toEqual([
      { sessionId: 'worker-b', path: '/chats/worker-b' },
      { sessionId: 'queen', path: '/chats/queen' },
    ])
  })

  it('keeps the Queen when one of her Workers cannot be deleted', async () => {
    log.refused = new Set(['worker-b'])

    await expect(
      runInHive('delete-refused', () => deleteSessionWithHive(QUEEN, {})),
    ).rejects.toThrow(
      '1 Worker of the 3 under this session could not be deleted, so the session was kept, archived. The 2 Workers already deleted stay deleted. Session deletion was refused because fork fork-1 still depends on it.',
    )
    expect(log.commands).not.toContain('delete:queen')
    expect(log.commands).toContain('delete:grandchild')
  })

  // A project removal deletes the project's Sessions leaves first itself, so the Workers still
  // under one are outside the project: a moved Chat's earlier Workers, left in its Chat folder.
  // Deleting the Chat alone was refused, and the removal failed (ADR 0076).
  it('deletes the Workers still under a Session a project removal deletes, each as part of it', async () => {
    await runInHive('project-removal', (sql) =>
      settle(sql, 'worker-b').pipe(
        Effect.andThen(deleteSessionWithHive(QUEEN, { removingProject: true })),
      ),
    )

    expect(log.commands).toEqual([
      'archive:queen',
      'archive:worker-a',
      'archive:worker-b',
      'archive:grandchild',
      'delete:grandchild',
      'delete:worker-a',
      'delete:worker-b',
      'delete:queen',
    ])
    expect(log.removingProject).toEqual(['grandchild', 'worker-a', 'worker-b', 'queen'])
  })

  // The person confirms Remove project before any deletion starts. A Worker spawned after that,
  // by a Run still going or a Hive wake, was archived, stopped and deleted with the Session
  // without being confirmed; the removal now fails as the confirmation would have (PR #580).
  it.each([
    {
      busy: 'a Worker under it works on its Delegation, its Run over',
      seed: (_sql: SqlClient.SqlClient) => Effect.void,
      refusal: 'A Worker under this session is still working',
    },
    {
      busy: 'the session itself is running',
      seed: (sql: SqlClient.SqlClient) =>
        settle(sql, 'worker-b').pipe(Effect.andThen(running(sql, 'queen'))),
      refusal: 'This session is still running',
    },
    {
      busy: 'a Worker under it is running, its Delegation settled',
      seed: (sql: SqlClient.SqlClient) =>
        settle(sql, 'worker-b').pipe(Effect.andThen(running(sql, 'grandchild'))),
      refusal: 'A Worker under this session is still working',
    },
  ])(
    'keeps the whole Hive, archiving nothing, when a project removal finds $busy',
    async ({ seed, refusal }) => {
      const result = await runInHive('project-removal-busy', (sql) =>
        Effect.gen(function* () {
          yield* seed(sql)
          const outcome = yield* Effect.result(
            deleteSessionWithHive(QUEEN, { removingProject: true }),
          )
          return {
            refusal: Result.isFailure(outcome) ? String(outcome.failure) : 'The Hive was deleted.',
            states: yield* archiveStates(sql),
          }
        }),
      )

      expect(result.refusal).toContain(refusal)
      expect(log.commands).toEqual([])
      expect(result.states).toEqual({
        queen: false,
        'worker-a': false,
        'worker-b': false,
        grandchild: false,
      })
    },
  )
})
