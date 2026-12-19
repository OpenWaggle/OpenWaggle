import { SessionId } from '@shared/types/brand'
import { fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SessionDeletionRecord } from '../../store/session-details/session-deletion-journal'
import type { UnusedHandoffSeed } from '../../store/session-details/session-row-deletion'
import { createSessionProjectionDeletionMethods } from '../sqlite-session-projection-deletion'

const logged = vi.hoisted(() => {
  const lines: { level: string; message: string; data: unknown }[] = []
  return { lines }
})

vi.mock('../../logger', () => ({
  createLogger: () => ({
    debug: () => undefined,
    info: () => undefined,
    warn: (message: string, data: unknown) => logged.lines.push({ level: 'warn', message, data }),
    error: (message: string, data: unknown) => logged.lines.push({ level: 'error', message, data }),
  }),
}))

const PENDING = SessionId('session-half-deleted')

/** A deletion the Host journaled and did not finish: only its journal row is left to drop. */
const finished: SessionDeletionRecord = {
  phase: 'pi-file-cleanup-complete',
  resumed: true,
  piSessionFile: null,
  stagedPiSessionFile: null,
  projectPath: '/project',
  worktreeProjectPath: null,
  worktreePath: null,
  checkpointRefs: [],
  chatFolderWorkspaceId: null,
  keptWorktreePath: null,
}

/*
 * PR #610 round 8 review B, note 2: the Host forgets leftover planned worktrees before it
 * recovers its pending Session deletions. Both were in one promise, so a database error in the
 * first ended the recovery before any deletion was looked at.
 */
describe('recovering pending Session deletions when the Host starts', () => {
  const store = {
    forgetUnboundPendingWorktrees: vi.fn<() => Promise<UnusedHandoffSeed[]>>(async () => []),
    listPendingSessionDeletions: vi.fn(async () => [PENDING]),
    getSessionDetail: vi.fn(async () => null),
    getSessionDeletion: vi.fn(async () => finished),
    abandonSessionDeletion: vi.fn(async () => undefined),
  }
  const releaseHandoffSeeds = vi.fn(async () => undefined)
  const recover = () =>
    Effect.runPromise(
      createSessionProjectionDeletionMethods(
        fromPartial({ store, releaseHandoffSeeds }),
      ).recoverPendingDeletions(),
    )

  beforeEach(() => {
    vi.clearAllMocks()
    logged.lines.length = 0
  })

  it('goes on to the pending deletions when the planned worktrees cannot be forgotten', async () => {
    store.forgetUnboundPendingWorktrees.mockRejectedValueOnce(new Error('database is locked'))

    await recover()

    expect(store.abandonSessionDeletion).toHaveBeenCalledWith(PENDING)
    expect(logged.lines).toEqual([
      {
        level: 'warn',
        message: 'Could not forget the planned worktrees that no Session is bound to.',
        data: { error: 'Error: database is locked' },
      },
    ])
  })

  it('logs nothing when they are forgotten', async () => {
    await recover()

    expect(store.forgetUnboundPendingWorktrees).toHaveBeenCalledOnce()
    expect(store.abandonSessionDeletion).toHaveBeenCalledWith(PENDING)
    expect(logged.lines).toEqual([])
  })

  // Note 1 of the same review: a forgotten planned worktree's handoff snapshot is released.
  it('hands the snapshots of the forgotten planned worktrees over to be released', async () => {
    const seed = {
      projectPath: '/project',
      snapshotRef: 'refs/openwaggle/workspace-handoffs/workspace-left',
    }
    store.forgetUnboundPendingWorktrees.mockResolvedValueOnce([seed])

    await recover()

    expect(releaseHandoffSeeds).toHaveBeenCalledExactlyOnceWith([seed])
    expect(store.abandonSessionDeletion).toHaveBeenCalledWith(PENDING)
  })
})

/*
 * #634: a failed recovery said "Session remains visible" with no phase, though the Session's row
 * is deleted once the durable delete commits and only its cleanup was left.
 */
describe('what a failed recovery logs', () => {
  const journaled = (phase: SessionDeletionRecord['phase']) => ({ ...finished, phase })
  const store = {
    forgetUnboundPendingWorktrees: vi.fn(async () => []),
    listPendingSessionDeletions: vi.fn(async () => [PENDING]),
    getSessionDetail: vi.fn<() => Promise<{ readonly piSessionFile: string } | null>>(
      async () => null,
    ),
    getSessionDeletion: vi.fn<() => Promise<SessionDeletionRecord | null>>(async () => null),
    prepareSessionDeletion: vi.fn(async () => journaled('prepared')),
    commitSessionDeletion: vi.fn(async () => {
      throw new Error('database is locked')
    }),
    abandonSessionDeletion: vi.fn(async () => undefined),
  }
  const deleteCheckpointRefs = vi.fn(async () => {
    throw new Error(
      'Could not list turn checkpoint refs for Session x: Git could not run (EACCES).',
    )
  })
  const recover = () =>
    Effect.runPromise(
      createSessionProjectionDeletionMethods(
        fromPartial({
          store,
          releaseHandoffSeeds: async () => undefined,
          pruneSessionWorktree: async () => ({ status: 'ready-for-deletion' }),
          deleteCheckpointRefs,
        }),
      ).recoverPendingDeletions(),
    )

  beforeEach(() => {
    vi.clearAllMocks()
    logged.lines.length = 0
  })

  it('says the Session remains when its deletion failed before the durable delete', async () => {
    store.getSessionDetail.mockResolvedValueOnce({ piSessionFile: '/sessions/pending.jsonl' })

    await recover()

    expect(logged.lines).toEqual([
      {
        level: 'error',
        message: 'Pending Session deletion recovery failed; Session remains visible.',
        data: { error: 'Error: database is locked', sessionId: PENDING, phase: 'prepared' },
      },
    ])
  })

  it('says the Session is already deleted when only its cleanup failed, and where', async () => {
    store.getSessionDeletion.mockResolvedValue(journaled('durable-delete-complete'))

    await recover()

    expect(logged.lines).toEqual([
      {
        level: 'error',
        message:
          'Pending Session deletion cleanup failed; the Session is already deleted, and its cleanup is tried again at the next start.',
        data: {
          error:
            'Error: Could not list turn checkpoint refs for Session x: Git could not run (EACCES).',
          sessionId: PENDING,
          phase: 'durable-delete-complete',
        },
      },
    ])
  })

  it('says so when the journal cannot be read after the failure', async () => {
    store.getSessionDeletion
      .mockResolvedValueOnce(journaled('durable-delete-complete'))
      .mockRejectedValueOnce(new Error('database is locked'))

    await recover()

    expect(logged.lines).toEqual([
      {
        level: 'error',
        message: 'Pending Session deletion recovery failed, and its journal could not be read.',
        data: {
          error:
            'Error: Could not list turn checkpoint refs for Session x: Git could not run (EACCES).',
          sessionId: PENDING,
          phase: 'unreadable',
          journalError: 'Error: database is locked',
        },
      },
    ])
  })
})
