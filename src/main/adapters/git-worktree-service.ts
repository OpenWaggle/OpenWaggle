import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { appLifecycle } from '../host-shell/app-lifecycle'
import { appPaths } from '../host-shell/app-paths'
import { GitWorktreeService } from '../ports/git-worktree-service'
import {
  activateWarmWorktreePool,
  disposeWarmWorktreePool,
} from '../services/git/worktree-warm-pool'
import {
  createGitWorktree,
  listGitWorktrees,
  removeGitWorktree,
  validateGitWorktreeRemoval,
} from './git/worktree'
import { loadWorkspaceHandoff, WORKTREE_CHECKS_UNAVAILABLE } from './git/workspace-handoff-module'
import { inspectLinkedWorktree } from './git/worktree-membership'
import { ensureSessionWorktreeLocked } from './git/worktree-session-lock'
import {
  checkoutTopLevel,
  countUncommittedChanges,
  countUnpublishedCommits,
} from './git/worktree-usage-git'

export const GitWorktreeServiceLive = Layer.effect(
  GitWorktreeService,
  Effect.gen(function* () {
    activateWarmWorktreePool()
    yield* Effect.addFinalizer(() => Effect.promise(disposeWarmWorktreePool))
    return GitWorktreeService.of({
      create: (projectPath, payload) =>
        Effect.promise(() => createGitWorktree(projectPath, payload)),
      remove: (projectPath, payload) =>
        Effect.promise(() => removeGitWorktree(projectPath, payload)),
      validateRemoval: (projectPath, payload) =>
        Effect.promise(() => validateGitWorktreeRemoval(projectPath, payload)),
      inspectLinkedWorktree: (projectPath, candidatePath) =>
        Effect.tryPromise({
          try: () => inspectLinkedWorktree(projectPath, candidatePath),
          catch: (error) => (error instanceof Error ? error : new Error(String(error))),
        }),
      list: (projectPath) => Effect.promise(() => listGitWorktrees(projectPath)),
      countUnpublishedCommits: (worktreePath) =>
        Effect.promise(() => countUnpublishedCommits(worktreePath)),
      countUncommittedChanges: (worktreePath) =>
        Effect.promise(() => countUncommittedChanges(worktreePath)),
      checkSubmoduleRemoval: (worktreePath) =>
        Effect.promise(() =>
          // A handoff module that cannot be loaded keeps the worktree, as unread submodules do.
          loadWorkspaceHandoff().then(
            (handoff) => handoff.submoduleRemovalRefusal(worktreePath),
            () => WORKTREE_CHECKS_UNAVAILABLE,
          ),
        ),
      ensureSessionWorktreeLocked: (projectPath, worktreePath) =>
        Effect.promise(() => ensureSessionWorktreeLocked(projectPath, worktreePath)),
      // A packaged app runs from its bundle, which is no checkout, so this is null there.
      applicationCheckout: () =>
        Effect.promise(() =>
          appLifecycle.isPackaged() ? Promise.resolve(null) : checkoutTopLevel(appPaths.appRoot()),
        ),
    })
  }),
)
