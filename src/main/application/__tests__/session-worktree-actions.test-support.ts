import type { WorktreeInventoryEntry } from '@shared/types/worktree-inventory'
import { sessionWorktreeBranch } from '@shared/utils/worktree'
import { fromAny } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Layer from 'effect/Layer'
import type { WorkspaceGenerationCheck } from '../../domain/workspace-generation'
import { ActionRunService } from '../../ports/action-run-service'
import { DesktopServiceBroker } from '../../ports/desktop-service-broker'
import { GitWorktreeService } from '../../ports/git-worktree-service'
import { SessionAuthorizationTargetRepository } from '../../ports/session-authorization-target-repository'
import { SessionProjectionRepository } from '../../ports/session-projection-repository'
import {
  type SessionWorkspaceResource,
  SessionWorkspaceResourceRepository,
} from '../../ports/session-workspace-resource-repository'
import { TerminalService } from '../../ports/terminal-service'
import { WorkspacePreparationService } from '../../ports/workspace-preparation-service'
import { SettingsService } from '../../services/settings-service'

/** Fixtures for `session-worktree-actions.unit.test.ts`. */

export const PROJECT = '/repo'

/** Set by each test's setup: a real folder for the worktree. */
export const paths = { root: '', worktree: '' }

export function entry(overrides: Partial<WorktreeInventoryEntry> = {}) {
  const result: WorktreeInventoryEntry = {
    path: paths.worktree,
    projectPath: PROJECT,
    branch: 'openwaggle/session-1',
    managed: true,
    sessions: [
      {
        sessionId: 'session-1',
        title: 'Fix the parser',
        archived: true,
        archivedAt: 1,
        running: false,
        owner: true,
      },
    ],
    blockers: [],
    uncommittedChangeCount: 0,
    unpublishedCommitCount: 0,
    archivedAt: 1,
    group: 'safe',
    attention: [],
    automaticRemoval: { kind: 'not-applicable' },
    ...overrides,
  }
  return result
}

export function workspace(overrides: Partial<SessionWorkspaceResource> = {}) {
  const result: SessionWorkspaceResource = {
    id: 'workspace-1',
    projectPath: PROJECT,
    kind: 'managed-worktree',
    workingPath: paths.worktree,
    pending: false,
    worktreeBranch: sessionWorktreeBranch('session-1'),
    ...overrides,
  }
  return result
}

export function replaced() {
  const check: WorkspaceGenerationCheck = {
    status: 'replaced',
    workspacePath: paths.worktree,
    recorded: { device: '1', inode: '2', birthtime: '0' },
    observed: { device: '1', inode: '3', birthtime: '0' },
  }
  return check
}

/**
 * What the inventory read, Settings' removal and the composer's recreate use. They are mocked, so
 * these only satisfy their types: a call into one fails the test.
 */
export const unusedServices = Layer.mergeAll(
  Layer.succeed(ActionRunService, fromAny({})),
  Layer.succeed(DesktopServiceBroker, fromAny({})),
  Layer.succeed(TerminalService, fromAny({})),
  Layer.succeed(SettingsService, fromAny({})),
  Layer.succeed(SessionAuthorizationTargetRepository, fromAny({})),
  Layer.succeed(FileSystem.FileSystem, fromAny({})),
)

export function layer(bound: SessionWorkspaceResource | null = workspace()) {
  return Layer.mergeAll(
    unusedServices,
    Layer.succeed(
      GitWorktreeService,
      fromAny({
        list: () =>
          Effect.succeed({
            worktrees: [
              { path: PROJECT, branch: 'main', head: 'a', isMain: true },
              { path: paths.worktree, branch: 'openwaggle/session-1', head: 'b', isMain: false },
              { path: `${paths.root}/session-other`, branch: 'other', head: 'c', isMain: false },
            ],
          }),
      }),
    ),
    Layer.succeed(
      SessionWorkspaceResourceRepository,
      fromAny({
        getBound: () => Effect.succeed(bound),
        listWorkspaceOccupants: () =>
          Effect.succeed([
            { sessionId: 'session-1', sessionProjectPath: PROJECT },
            { sessionId: 'session-queen', sessionProjectPath: PROJECT },
            // A project inside the same repository: its worktrees are listed by Git as well.
            { sessionId: 'session-other', sessionProjectPath: `${PROJECT}/packages/app` },
          ]),
      }),
    ),
    Layer.succeed(
      SessionProjectionRepository,
      fromAny({ getOptional: () => Effect.succeed({ worktreeBaseRef: 'release/1.0' }) }),
    ),
    Layer.succeed(
      WorkspacePreparationService,
      fromAny({
        inspectWorkspaceGeneration: () => Effect.succeed(replaced()),
        isSetupRunning: () => Effect.succeed(false),
      }),
    ),
  )
}
