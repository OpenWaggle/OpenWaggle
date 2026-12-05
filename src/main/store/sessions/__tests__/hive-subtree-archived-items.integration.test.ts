import { SESSION_NOT_ARCHIVED_MESSAGE } from '@shared/types/archived-items'
import { SessionId } from '@shared/types/brand'
import * as Effect from 'effect/Effect'
import { describe, expect, it, vi } from 'vitest'
import {
  organizeAlone,
  QUEEN,
  useHiveRemovalHost,
  withArchivedItemStates,
} from './hive-subtree-removal.test-support'

/**
 * Settings > Archived items deletes an archived Session with the archived Workers under it, and
 * deletes none of them when one was restored since it was selected.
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

const { archiveSessionWithHive, deleteSessionWithHive } =
  await import('../../../application/host-ui-hive-removal-operations')
const { deleteArchivedSessions } =
  await import('../../../application/host-ui-archived-items-operations')

describe('Deleting an archived Session with its Hive from Archived items', () => {
  const { log, runInHive } = useHiveRemovalHost(
    'openwaggle-hive-archived-items-',
    dispatchLocalSessionCommandMock,
  )

  it.each([
    ['the Queen', 'queen', SESSION_NOT_ARCHIVED_MESSAGE],
    ['one of her Workers', 'worker-b', 'A Worker under this session is not archived'],
  ])(
    'deletes nothing from Archived items when %s was restored since',
    async (_, restored, message) => {
      await expect(
        runInHive(`restored-${restored}`, () =>
          Effect.gen(function* () {
            yield* archiveSessionWithHive(QUEEN)
            yield* organizeAlone('unarchive', restored)
            log.commands = []
            return yield* deleteSessionWithHive(QUEEN, { requireArchived: true })
          }),
        ),
      ).rejects.toThrow(message)
      expect(log.commands).toEqual([])
    },
  )

  it('reports the Workers a failed Archived items deletion already took as deleted', async () => {
    log.refused = new Set(['worker-b'])
    const result = await runInHive('archived-items-partial', () =>
      Effect.gen(function* () {
        yield* archiveSessionWithHive(QUEEN)
        return yield* withArchivedItemStates(
          ['queen', 'grandchild'],
          deleteArchivedSessions([[QUEEN, SessionId('grandchild')]]),
        )
      }),
    )

    expect(result).toMatchObject({ deleted: ['grandchild'], skipped: [], missing: [] })
    expect(result.failed).toEqual([
      {
        sessionId: 'queen',
        message: expect.stringContaining(
          '1 Worker of the 3 under this session could not be deleted',
        ),
      },
    ])
  })

  it('reports the Workers as deleted when only the Queen herself is refused', async () => {
    log.refused = new Set(['queen'])
    const result = await runInHive('archived-items-root-refused', () =>
      Effect.gen(function* () {
        yield* archiveSessionWithHive(QUEEN)
        return yield* withArchivedItemStates(
          ['queen', 'worker-a'],
          deleteArchivedSessions([[QUEEN, SessionId('worker-a')]]),
        )
      }),
    )

    expect(result).toMatchObject({ deleted: ['worker-a'], skipped: [], missing: [] })
    expect(result.failed).toEqual([
      {
        sessionId: 'queen',
        message: expect.stringContaining(
          'The 3 Workers under it were deleted and stay deleted. Session deletion was refused',
        ),
      },
    ])
  })

  it('deletes an archived Queen from Archived items with her Workers, reporting each once', async () => {
    const result = await runInHive('archived-items', () =>
      Effect.gen(function* () {
        yield* archiveSessionWithHive(QUEEN)
        log.commands = []
        return yield* withArchivedItemStates(
          ['queen', 'worker-a'],
          deleteArchivedSessions([[QUEEN, SessionId('worker-a')]]),
        )
      }),
    )

    // Settings deletes only archived Sessions, so nothing is archived again first.
    expect(log.commands).toEqual([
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
      keptChatFolders: [],
    })
  })
})
