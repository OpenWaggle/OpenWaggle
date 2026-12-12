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
