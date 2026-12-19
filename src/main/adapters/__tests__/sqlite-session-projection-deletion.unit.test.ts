import { SessionId } from '@shared/types/brand'
import { fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NoopActionRunServiceLayer } from '../../application/__tests__/action-run-service-test-layer'
import { NoopWorkspacePreparationLayer } from '../../application/__tests__/workspace-preparation-test-layer'
import { SessionTranscriptFiles } from '../../ports/session-transcript-files'
import { SessionWorkspaceResourceRepository } from '../../ports/session-workspace-resource-repository'
import type { SessionDeletionRecord } from '../../store/session-details/session-deletion-journal'
import type { CheckpointRefSnapshot } from '../git/turn-checkpoint-refs'

const {
  commitSessionDeletionMock,
  deleteTurnCheckpointRefsMock,
  abandonSessionDeletionMock,
  getSessionDeletionMock,
  listPendingSessionDeletionsMock,
  markSessionDeletionExternalCleanupCompleteMock,
  markSessionPiFileCleanupCompleteMock,
  prepareSessionPiFileCleanupMock,
  prepareSessionDeletionMock,
  prepareSessionCheckpointRefCleanupMock,
  pruneSessionWorktreeMock,
  restoreTurnCheckpointRefsMock,
} = vi.hoisted(() => ({
  commitSessionDeletionMock: vi.fn(),
  deleteTurnCheckpointRefsMock: vi.fn(
    async (
      _projectPath: string,
      _sessionId: string,
      beforeDelete?: (refs: readonly CheckpointRefSnapshot[]) => Promise<void>,
    ) => {
      const refs: readonly CheckpointRefSnapshot[] = []
      await beforeDelete?.(refs)
      return refs
    },
  ),
  abandonSessionDeletionMock: vi.fn(async () => undefined),
  getSessionDeletionMock: vi.fn(async () => null),
  listPendingSessionDeletionsMock: vi.fn<() => Promise<SessionId[]>>(async () => []),
  markSessionDeletionExternalCleanupCompleteMock: vi.fn(async () => undefined),
  markSessionPiFileCleanupCompleteMock: vi.fn(async () => undefined),
  prepareSessionPiFileCleanupMock: vi.fn<() => Promise<SessionDeletionRecord>>(async () => ({
    phase: 'pi-file-cleanup-pending' as const,
    resumed: true,
    piSessionFile: null,
    stagedPiSessionFile: null,
    projectPath: '/project',
    worktreeProjectPath: '/project',
    worktreePath: '/project/.worktrees/session-managed',
    checkpointRefs: [],
    chatFolderWorkspaceId: null,
    keptWorktreePath: null,
  })),
  prepareSessionDeletionMock: vi.fn<() => Promise<SessionDeletionRecord>>(async () => ({
    phase: 'prepared' as const,
    resumed: false,
    piSessionFile: null,
    stagedPiSessionFile: null,
    projectPath: '/project',
    worktreeProjectPath: '/project',
    worktreePath: '/project/.worktrees/session-managed',
    checkpointRefs: [],
    chatFolderWorkspaceId: null,
    keptWorktreePath: null,
  })),
  prepareSessionCheckpointRefCleanupMock: vi.fn(async () => undefined),
  pruneSessionWorktreeMock: vi.fn(),
  restoreTurnCheckpointRefsMock: vi.fn(async () => undefined),
}))

/** A journaled deletion of the managed-worktree Session these tests delete. */
function deletionRecord(
  phase: SessionDeletionRecord['phase'],
  overrides: Partial<SessionDeletionRecord> = {},
) {
  const record: SessionDeletionRecord = {
    phase,
    resumed: true,
    piSessionFile: null,
    stagedPiSessionFile: null,
    projectPath: '/project',
    worktreeProjectPath: '/project',
    worktreePath: '/project/.worktrees/session-managed',
    checkpointRefs: [],
    chatFolderWorkspaceId: null,
    keptWorktreePath: null,
    ...overrides,
  }
  return record
}

vi.mock('../../store/session-details', () => ({
  getSessionDetail: vi.fn(async () => ({
    id: SessionId('session-managed'),
    projectPath: '/project',
    worktreePath: null,
  })),
  getBoundWorkspaceResource: vi.fn(async () => ({
    id: 'workspace-managed',
    projectPath: '/project',
    kind: 'managed-worktree',
    workingPath: '/project/.worktrees/session-managed',
  })),
  listSessionWorktreeRefs: vi.fn(async () => [
    {
      sessionId: 'session-managed',
      worktreePath: '/project/.worktrees/session-managed',
    },
  ]),
  clearSessionWorktree: vi.fn(async () => undefined),
  forgetUnboundPendingWorktrees: vi.fn(async () => []),
  commitSessionDeletion: commitSessionDeletionMock,
  getSessionDeletion: getSessionDeletionMock,
  abandonSessionDeletion: abandonSessionDeletionMock,
  listPendingSessionDeletions: listPendingSessionDeletionsMock,
  markSessionDeletionExternalCleanupComplete: markSessionDeletionExternalCleanupCompleteMock,
  markSessionPiFileCleanupComplete: markSessionPiFileCleanupCompleteMock,
  prepareSessionPiFileCleanup: prepareSessionPiFileCleanupMock,
  prepareSessionDeletion: prepareSessionDeletionMock,
  prepareSessionCheckpointRefCleanup: prepareSessionCheckpointRefCleanupMock,
}))

vi.mock('../../store/turn-checkpoints', () => ({
  listTurnCheckpoints: vi.fn(async () => []),
}))

vi.mock('../git/turn-checkpoint-refs', () => ({
  deleteSessionTurnCheckpointRefs: deleteTurnCheckpointRefsMock,
  restoreSessionTurnCheckpointRefs: restoreTurnCheckpointRefsMock,
}))

vi.mock('../../store/pinned-sessions', () => ({}))

vi.mock('../../services/git/session-worktree-prune', () => ({
  pruneSessionWorktree: pruneSessionWorktreeMock,
}))

import { SessionProjectionRepository } from '../../ports/session-projection-repository'
import { SqliteSessionProjectionRepositoryLive } from '../sqlite-session-projection-repository'

const noTranscriptCopies = SessionTranscriptFiles.of({
  listTranscriptFiles: () => Effect.succeed([]),
})

function deleteManagedSession() {
  return Effect.runPromise(
    Effect.gen(function* () {
      const repository = yield* SessionProjectionRepository
      yield* repository.delete(SessionId('session-managed'))
    }).pipe(
      Effect.provide(SqliteSessionProjectionRepositoryLive),
      Effect.provide(NoopActionRunServiceLayer),
      Effect.provide(NoopWorkspacePreparationLayer),
      Effect.provideService(SessionWorkspaceResourceRepository, fromPartial({})),
      Effect.provideService(SessionTranscriptFiles, noTranscriptCopies),
    ),
  )
}

function recoverPendingDeletions() {
  return Effect.runPromise(
    Effect.gen(function* () {
      const repository = yield* SessionProjectionRepository
      yield* repository.recoverPendingDeletions?.() ?? Effect.void
    }).pipe(
      Effect.provide(SqliteSessionProjectionRepositoryLive),
      Effect.provide(NoopActionRunServiceLayer),
      Effect.provide(NoopWorkspacePreparationLayer),
      Effect.provideService(SessionWorkspaceResourceRepository, fromPartial({})),
      Effect.provideService(SessionTranscriptFiles, noTranscriptCopies),
    ),
  )
}

describe('SQLite Session projection deletion', () => {
  beforeEach(() => {
    commitSessionDeletionMock.mockReset()
    commitSessionDeletionMock.mockResolvedValue({
      ...deletionRecord('durable-delete-complete', { resumed: true }),
      unusedHandoffSeeds: [],
    })
    deleteTurnCheckpointRefsMock.mockReset()
    deleteTurnCheckpointRefsMock.mockImplementation(
      async (_projectPath, _sessionId, beforeDelete) => {
        await beforeDelete?.([])
        return []
      },
    )
    pruneSessionWorktreeMock.mockReset()
    restoreTurnCheckpointRefsMock.mockReset()
    restoreTurnCheckpointRefsMock.mockResolvedValue(undefined)
    abandonSessionDeletionMock.mockReset()
    abandonSessionDeletionMock.mockResolvedValue(undefined)
    getSessionDeletionMock.mockReset()
    getSessionDeletionMock.mockResolvedValue(null)
    listPendingSessionDeletionsMock.mockReset()
    listPendingSessionDeletionsMock.mockResolvedValue([])
    markSessionDeletionExternalCleanupCompleteMock.mockReset()
    markSessionDeletionExternalCleanupCompleteMock.mockResolvedValue(undefined)
    markSessionPiFileCleanupCompleteMock.mockReset()
    markSessionPiFileCleanupCompleteMock.mockResolvedValue(undefined)
    prepareSessionPiFileCleanupMock.mockReset()
    prepareSessionPiFileCleanupMock.mockResolvedValue(
      deletionRecord('pi-file-cleanup-pending', { resumed: true }),
    )
    prepareSessionCheckpointRefCleanupMock.mockReset()
    prepareSessionCheckpointRefCleanupMock.mockResolvedValue(undefined)
    prepareSessionDeletionMock.mockReset()
    prepareSessionDeletionMock.mockResolvedValue(deletionRecord('prepared', { resumed: false }))
  })

  it('keeps the Session discoverable when worktree safety validation refuses deletion', async () => {
    pruneSessionWorktreeMock.mockResolvedValue({
      status: 'retained',
      reason: 'worktree-removal-refused',
    })

    await expect(deleteManagedSession()).rejects.toThrow()
    expect(commitSessionDeletionMock).not.toHaveBeenCalled()
    expect(restoreTurnCheckpointRefsMock).not.toHaveBeenCalled()
    expect(abandonSessionDeletionMock).toHaveBeenCalledWith(SessionId('session-managed'))
  })

  it('commits Session deletion before workspace cleanup starts', async () => {
    pruneSessionWorktreeMock.mockResolvedValue({ status: 'ready-for-deletion' })

    await expect(deleteManagedSession()).resolves.toBeUndefined()
    expect(pruneSessionWorktreeMock).toHaveBeenCalledWith(
      expect.objectContaining({ worktreePath: '/project/.worktrees/session-managed' }),
      expect.any(Object),
    )
    expect(commitSessionDeletionMock).toHaveBeenCalledWith(SessionId('session-managed'))
  })

  it('retains every SQLite checkpoint when fallible Git ref cleanup is refused', async () => {
    pruneSessionWorktreeMock.mockResolvedValue({ status: 'ready-for-deletion' })
    deleteTurnCheckpointRefsMock.mockImplementationOnce(() => {
      throw new Error('git ref cleanup failed')
    })

    await expect(deleteManagedSession()).rejects.toThrow()
    expect(pruneSessionWorktreeMock).toHaveBeenCalledOnce()
    expect(pruneSessionWorktreeMock).toHaveBeenCalledWith(
      expect.objectContaining({ validateOnly: true }),
      expect.any(Object),
    )
    expect(commitSessionDeletionMock).toHaveBeenCalledOnce()
  })

  it('does not start external cleanup when the atomic SQLite deletion fails', async () => {
    pruneSessionWorktreeMock.mockResolvedValue({ status: 'ready-for-deletion' })
    commitSessionDeletionMock.mockRejectedValueOnce(new Error('database unavailable'))

    await expect(deleteManagedSession()).rejects.toThrow()
    expect(deleteTurnCheckpointRefsMock).not.toHaveBeenCalled()
    expect(pruneSessionWorktreeMock).toHaveBeenCalledOnce()
    expect(pruneSessionWorktreeMock).toHaveBeenCalledWith(
      expect.objectContaining({ validateOnly: true }),
      expect.any(Object),
    )
    expect(abandonSessionDeletionMock).toHaveBeenCalledWith(SessionId('session-managed'))
  })

  it('resumes a journaled post-cleanup deletion without repeating external mutations', async () => {
    listPendingSessionDeletionsMock.mockResolvedValueOnce([SessionId('session-managed')])
    prepareSessionDeletionMock.mockResolvedValueOnce(
      deletionRecord('external-cleanup-complete', { resumed: true }),
    )

    await expect(recoverPendingDeletions()).resolves.toBeUndefined()

    expect(deleteTurnCheckpointRefsMock).not.toHaveBeenCalled()
    expect(pruneSessionWorktreeMock).not.toHaveBeenCalled()
    expect(commitSessionDeletionMock).not.toHaveBeenCalled()
  })

  it('resumes journaled Pi file cleanup before deleting the SQLite Session', async () => {
    listPendingSessionDeletionsMock.mockResolvedValueOnce([SessionId('session-managed')])
    prepareSessionDeletionMock.mockResolvedValueOnce(
      deletionRecord('pi-file-cleanup-pending', { resumed: true }),
    )

    await expect(recoverPendingDeletions()).resolves.toBeUndefined()

    expect(markSessionPiFileCleanupCompleteMock).toHaveBeenCalledWith(SessionId('session-managed'))
    expect(abandonSessionDeletionMock).toHaveBeenCalledWith(SessionId('session-managed'))
  })

  it('restores durably journaled checkpoint refs when resumed pruning is refused', async () => {
    const refs = [{ name: 'refs/openwaggle/checkpoint', objectId: 'abc123' }]
    listPendingSessionDeletionsMock.mockResolvedValueOnce([SessionId('session-managed')])
    prepareSessionDeletionMock.mockResolvedValueOnce(
      deletionRecord('checkpoint-ref-cleanup-pending', { resumed: true, checkpointRefs: refs }),
    )
    deleteTurnCheckpointRefsMock.mockResolvedValueOnce(refs)
    pruneSessionWorktreeMock.mockResolvedValue({
      status: 'retained',
      reason: 'worktree-removal-refused',
    })

    await expect(recoverPendingDeletions()).resolves.toBeUndefined()

    expect(restoreTurnCheckpointRefsMock).toHaveBeenCalledWith('/project', refs)
    expect(abandonSessionDeletionMock).not.toHaveBeenCalled()
    expect(commitSessionDeletionMock).not.toHaveBeenCalled()
  })

  // Review of #643: the first pass deletes the refs before the worktree step, whose own delete
  // then finds none, so a kept worktree must still get the journaled refs back. A restore that
  // fails (a project folder that is gone, #634) must not hide why the cleanup failed.
  it.each([false, true])('puts the journaled refs back (restore fails: %s)', async (fails) => {
    const refs = [{ name: 'refs/openwaggle/checkpoint', objectId: 'abc123' }]
    pruneSessionWorktreeMock
      .mockResolvedValueOnce({ status: 'ready-for-deletion' })
      .mockResolvedValue({ status: 'retained', reason: 'worktree-removal-refused' })
    deleteTurnCheckpointRefsMock
      .mockImplementationOnce(async (_projectPath, _sessionId, beforeDelete) => {
        await beforeDelete?.(refs)
        return refs
      })
      .mockResolvedValueOnce([])
    if (fails) restoreTurnCheckpointRefsMock.mockRejectedValueOnce(new Error('folder is gone'))

    await expect(deleteManagedSession()).rejects.toMatchObject({
      cause: { message: expect.stringContaining('worktree-removal-refused') },
    })
    expect(restoreTurnCheckpointRefsMock).toHaveBeenCalledWith('/project', refs)
    expect(abandonSessionDeletionMock).not.toHaveBeenCalled()
  })
})
