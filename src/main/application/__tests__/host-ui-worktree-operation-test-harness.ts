import { fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { type Mock, vi } from 'vitest'
import { GitWorktreeService } from '../../ports/git-worktree-service'
import { SessionProjectionRepository } from '../../ports/session-projection-repository'
import {
  SessionWorkspaceResourceRepository,
  type SessionWorkspaceResourceRepositoryShape,
} from '../../ports/session-workspace-resource-repository'
import { NoopActionRunServiceLayer } from './action-run-service-test-layer'
import { NoopSessionDesktopLayer } from './desktop-service-test-layer'
import { NoopWorkspacePreparationLayer } from './workspace-preparation-test-layer'

/** Git and Workspace doubles for the Host's worktree operations. */
export const mocks: Record<
  'create' | 'admitRemoval' | 'finalizeRemoval' | 'remove' | 'validateRemoval' | 'preparationRead',
  Mock
> = {
  create: vi.fn(),
  admitRemoval: vi.fn(),
  finalizeRemoval: vi.fn(),
  remove: vi.fn(),
  validateRemoval: vi.fn(),
  preparationRead: vi.fn(),
}

export function workspaceRepository(input: {
  readonly admission?: 'reserved' | 'unavailable'
  readonly boundWorkspace?: null
  readonly candidates?: readonly {
    readonly id: string
    readonly projectPath: string
    readonly workingPath: string
  }[]
}) {
  return SessionWorkspaceResourceRepository.of({
    countBindings: () => Effect.succeed(0),
    countActiveBindings: () => Effect.succeed(0),
    countManagedWorktreeBindings: () => Effect.succeed(0),
    listManagedWorktreeRemovalCandidates: () => Effect.succeed(input.candidates ?? []),
    admitManagedWorktreeRemoval: (admissionInput) =>
      Effect.sync(() => {
        mocks.admitRemoval(admissionInput)
        return input.admission === 'unavailable'
          ? { status: 'unavailable' as const }
          : {
              status: 'reserved' as const,
              resourceId: 'removal-resource',
              createdReservation: true,
            }
      }),
    finalizeManagedWorktreeRemoval: (finalization) =>
      Effect.sync(() => mocks.finalizeRemoval(finalization)),
    getById: () => Effect.succeed(null),
    getBound: () => Effect.succeed(input.boundWorkspace ?? null),
    nameWorktreeBranch: () => Effect.succeed(false),
    getOwnedChatFolderPath: () => Effect.succeed(null),
    countOwnedChatFolders: () => Effect.succeed(0),
    listWorkspaceOccupants: () => Effect.succeed([]),
  })
}

export function operationLayer(
  repository: SessionWorkspaceResourceRepositoryShape,
  preparation = NoopWorkspacePreparationLayer,
) {
  return Layer.mergeAll(
    NoopSessionDesktopLayer,
    NoopActionRunServiceLayer,
    preparation,
    Layer.succeed(
      SessionProjectionRepository,
      fromPartial<SessionProjectionRepository['Service']>({
        resetWorktreeSetup: () => Effect.void,
      }),
    ),
    Layer.succeed(SessionWorkspaceResourceRepository, repository),
    Layer.succeed(
      GitWorktreeService,
      GitWorktreeService.of({
        create: (projectPath, payload) => Effect.promise(() => mocks.create(projectPath, payload)),
        remove: (projectPath, payload) => Effect.promise(() => mocks.remove(projectPath, payload)),
        validateRemoval: (projectPath, payload) =>
          Effect.promise(() => mocks.validateRemoval(projectPath, payload)),
        inspectLinkedWorktree: () => Effect.succeed('not-a-worktree'),
        list: () => Effect.succeed({ worktrees: [] }),
        countUnpublishedCommits: () => Effect.succeed(null),
        countUncommittedChanges: () => Effect.succeed(null),
        checkSubmoduleRemoval: () => Effect.succeed(null),
        ensureSessionWorktreeLocked: () => Effect.void,
        applicationCheckout: () => Effect.succeed(null),
      }),
    ),
  )
}
