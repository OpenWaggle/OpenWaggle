import type { GitWorktreeMutationResult } from '@shared/types/git'
import { fromPartial } from '@total-typescript/shoehorn'
import { Layer } from 'effect'
import * as Effect from 'effect/Effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NoopWorkspacePreparationLayer } from '../../../application/__tests__/workspace-preparation-test-layer'
import { SessionProjectionRepositoryError } from '../../../errors'
import { PINNED_SESSION_REPOSITORY_STUB } from '../../../ports/__tests__/session-projection-pin-stub'
import { ActionRunService } from '../../../ports/action-run-service'
import { GitWorktreeService } from '../../../ports/git-worktree-service'
import {
  NOTHING_KEPT,
  SessionProjectionRepository,
  type SessionProjectionRepositoryShape,
} from '../../../ports/session-projection-repository'
import {
  SessionWorkspaceResourceRepository,
  type SessionWorkspaceResourceRepositoryShape,
} from '../../../ports/session-workspace-resource-repository'

type WorktreeCreateHandler = (
  event: unknown,
  projectPath: unknown,
  payload: unknown,
) => Effect.Effect<
  GitWorktreeMutationResult,
  unknown,
  | ActionRunService
  | SessionProjectionRepository
  | SessionWorkspaceResourceRepository
  | GitWorktreeService
>

const handlers = new Map<string, WorktreeCreateHandler>()
const operationOrder: string[] = []
const resetWorktreeSetupMock = vi.fn<SessionProjectionRepositoryShape['resetWorktreeSetup']>(() =>
  Effect.sync(() => {
    operationOrder.push('setup-pending')
  }),
)

const mocks = vi.hoisted(() => ({
  createGitWorktree: vi.fn(),
  invalidateGitStatusCache: vi.fn(),
  resolveSessionWorktreeBranch: vi.fn(async () => 'ow/session-session-1'),
}))

vi.mock('../../typed-ipc', async () => {
  const { withLegacyHostOperation } = await import('../../__tests__/legacy-host-operations')
  return {
    hostHandle: withLegacyHostOperation((channel: string, handler: WorktreeCreateHandler) => {
      handlers.set(channel, handler)
    }),
    typedHandle: vi.fn((channel: string, handler: WorktreeCreateHandler) => {
      handlers.set(channel, handler)
    }),
  }
})

vi.mock('../../../services/git/worktree-service', () => ({
  createGitWorktree: mocks.createGitWorktree,
  listGitWorktrees: vi.fn(),
  removeGitWorktree: vi.fn(),
}))

vi.mock('../../../services/git-status-cache', () => ({
  getOrLoadCachedGitStatus: vi.fn(),
  invalidateGitStatusCache: mocks.invalidateGitStatusCache,
  subscribeGitStatusInvalidation: vi.fn(),
}))

vi.mock('../../../services/git/session-branch-resolution', () => ({
  resolveSessionWorktreeBranch: mocks.resolveSessionWorktreeBranch,
}))

const SessionProjectionLayer = Layer.succeed(
  SessionProjectionRepository,
  SessionProjectionRepository.of({
    get: () => Effect.die(new Error('not used')),
    getOptional: () => Effect.succeed(null),
    list: () => Effect.succeed([]),
    listDetails: () => Effect.succeed([]),
    create: () => Effect.die(new Error('not used')),
    delete: () => Effect.succeed(NOTHING_KEPT),
    archive: () => Effect.void,
    unarchive: () => Effect.void,
    listArchived: () => Effect.succeed([]),
    updateTitle: () => Effect.void,
    assignProvisionalTitle: () => Effect.succeed(true),
    setWorktreePlan: () => Effect.void,
    setAuthorizationMode: () => Effect.void,
    listTurnCheckpoints: () => Effect.succeed([]),
    getTurnDiff: () => Effect.succeed(null),
    getTurnDiffFiles: () => Effect.succeed([]),
    listTurnDiffFiles: () => Effect.succeed({}),
    setTurnCheckpointAnchor: () => Effect.void,
    ...PINNED_SESSION_REPOSITORY_STUB,
    resetWorktreeSetup: resetWorktreeSetupMock,
  }),
)

const { registerGitWorktreeHandlers } = await import('../worktree-handler')

async function invokeCreate(payload: unknown) {
  const handler = handlers.get('git:worktrees:create')
  if (!handler) throw new Error('the worktree create handler was not registered')
  return Effect.runPromise(
    handler({}, '/repo', payload).pipe(
      Effect.provide(
        Layer.mergeAll(
          NoopWorkspacePreparationLayer,
          SessionProjectionLayer,
          Layer.succeed(
            ActionRunService,
            fromPartial<ActionRunService['Service']>({
              stopWorkspaceRuns: () =>
                Effect.sync(() => {
                  operationOrder.push('stop-actions')
                }),
              withWorkspaceMutation: <A, E, R>(
                _workspaceId: string,
                operation: Effect.Effect<A, E, R>,
              ) => operation,
            }),
          ),
          Layer.succeed(
            SessionWorkspaceResourceRepository,
            fromPartial<SessionWorkspaceResourceRepositoryShape>({
              getBound: () =>
                Effect.succeed({
                  id: 'workspace-1',
                  projectPath: '/repo',
                  workingPath: '/worktree',
                  kind: 'managed-worktree',
                  worktreeBranch: 'ow/session-session-1',
                }),
            }),
          ),
          Layer.succeed(GitWorktreeService, {
            create: (projectPath, input) =>
              Effect.promise(() => mocks.createGitWorktree(projectPath, input)),
            remove: () => Effect.die(new Error('not used')),
            validateRemoval: () => Effect.die(new Error('not used')),
            inspectLinkedWorktree: () => Effect.die(new Error('not used')),
            list: () => Effect.die(new Error('not used')),
            countUnpublishedCommits: () => Effect.die(new Error('not used')),
            countUncommittedChanges: () => Effect.die(new Error('not used')),
            checkSubmoduleRemoval: () => Effect.die(new Error('not used')),
            ensureSessionWorktreeLocked: () => Effect.void,
            applicationCheckout: () => Effect.die(new Error('not used')),
          }),
        ),
      ),
    ),
  )
}

describe('git:worktrees:create Setup dispatch durability', () => {
  beforeEach(() => {
    handlers.clear()
    operationOrder.length = 0
    resetWorktreeSetupMock.mockReset().mockImplementation(() =>
      Effect.sync(() => {
        operationOrder.push('setup-pending')
      }),
    )
    mocks.createGitWorktree.mockReset().mockImplementation(async () => {
      operationOrder.push('git-create')
      return { ok: true, message: 'created', path: '/worktree' }
    })
    mocks.invalidateGitStatusCache.mockReset()
    mocks.resolveSessionWorktreeBranch.mockReset().mockResolvedValue('ow/session-session-1')
  })

  it('persists a new Setup generation before manually recreating a Session worktree', async () => {
    registerGitWorktreeHandlers()

    await expect(
      invokeCreate({
        path: '/worktree',
        branch: 'renderer-value-is-ignored',
        baseRef: 'main',
        sessionId: 'session-1',
      }),
    ).resolves.toMatchObject({ ok: true })

    expect(resetWorktreeSetupMock).toHaveBeenCalledWith('session-1', '/worktree')
    expect(operationOrder).toEqual(['stop-actions', 'setup-pending', 'git-create'])
    expect(mocks.createGitWorktree).toHaveBeenCalledWith('/repo', {
      path: '/worktree',
      branch: 'ow/session-session-1',
      baseRef: 'main',
      sessionId: 'session-1',
    })
  })

  it('does not mutate Git when the authoritative projection refuses recreation setup', async () => {
    resetWorktreeSetupMock.mockImplementation(() =>
      Effect.fail(
        new SessionProjectionRepositoryError({
          operation: 'resetWorktreeSetup',
          cause: new Error('The Session does not own this recorded worktree path.'),
        }),
      ),
    )
    registerGitWorktreeHandlers()

    await expect(
      invokeCreate({
        path: '/other-worktree',
        branch: 'ignored',
        baseRef: 'main',
        sessionId: 'session-1',
      }),
    ).rejects.toThrow()

    expect(mocks.createGitWorktree).not.toHaveBeenCalled()
  })

  it('ignores a renderer path override when resetting the authoritative Workspace setup', async () => {
    registerGitWorktreeHandlers()
    await expect(
      invokeCreate({
        path: '/other-worktree',
        branch: 'ignored',
        baseRef: 'main',
        sessionId: 'session-1',
      }),
    ).resolves.toMatchObject({ ok: true })
    expect(resetWorktreeSetupMock).toHaveBeenCalledWith('session-1', '/worktree')
    expect(mocks.createGitWorktree).toHaveBeenCalledWith(
      '/repo',
      expect.objectContaining({ path: '/worktree' }),
    )
  })
})
