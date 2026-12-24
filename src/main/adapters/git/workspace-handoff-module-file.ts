/**
 * The Workspace handoff's place in a built app. Moving a Session's work to another checkout
 * (session-workspace-handoff-preparation.ts, worktree-handoff-birth.ts), and the submodule and LFS
 * checks worktree birth and removal share with it (worktree-submodules.ts, worktree-lfs-bytes.ts),
 * are about 50 modules no process needs at startup. The Hive's worktree actions (list, remove,
 * recreate; session-worktree-actions.ts) ride along, since only an agent's or a person's request
 * runs them. The main build keeps them out of the main bundle, which the desktop app, the Session
 * Host and every CLI command read and compile at startup, and emits them to this file beside it
 * (scripts/vite/workspace-handoff-lazy-module.ts). The first handoff, worktree birth, removal
 * check or worktree action requires it (workspace-handoff-module.ts).
 *
 * The build scripts import this module, so it imports nothing.
 */
export const WORKSPACE_HANDOFF_MODULE_FILE_NAME = 'workspace-handoff-module.js'

/**
 * The main bundle's source modules the handoff and the worktree actions import, by their path from
 * the checkout. The emitted file holds none of them: the main bundle hands its own over when it
 * loads the file, so a process has one Git mutation lock, one set of mutation bounds, one logger
 * and one worktree inventory cache, whichever code takes them (`check:main-bundle` fails the file
 * if it holds any module a main chunk holds).
 */
export const WORKSPACE_HANDOFF_PEER_SOURCES = [
  'src/main/adapters/git/git-child-hooks.ts',
  'src/main/adapters/git/openwaggle-commit-identity.ts',
  'src/main/adapters/git/owning-project-path.ts',
  'src/main/adapters/git/platform-files.ts',
  'src/main/adapters/git/run-git.ts',
  'src/main/adapters/git/stream-git.ts',
  'src/main/adapters/git/workspace-handoff-lfs-downloads.ts',
  'src/main/adapters/git/worktree-failures.ts',
  'src/main/adapters/git/worktree-git.ts',
  'src/main/adapters/git/worktree-session-lock.ts',
  'src/main/adapters/platform/hashing.ts',
  'src/main/adapters/platform/platform-info.ts',
  'src/main/application/host-ui-worktree-operation.ts',
  'src/main/application/local-session-authorization-target.ts',
  'src/main/application/worktree-inventory-background.ts',
  'src/main/application/worktree-inventory.ts',
  'src/main/application/worktree-usage.ts',
  'src/main/domain/workspace-generation.ts',
  'src/main/logger.ts',
  'src/main/platform/platform-file-errors.ts',
  'src/main/platform/platform-services.ts',
  'src/main/ports/git-worktree-service.ts',
  'src/main/ports/session-projection-repository.ts',
  'src/main/ports/session-repository.ts',
  'src/main/ports/session-workspace-handoff-service.ts',
  'src/main/ports/session-workspace-resource-repository.ts',
  'src/main/ports/workspace-preparation-service.ts',
  'src/main/services/git/git-mutation-bounds.ts',
  'src/main/services/git/mutation-lock-file.ts',
  'src/main/services/git/mutation-lock.ts',
  'src/main/services/git/process-start.ts',
  'src/main/services/git/session-worktree-path.ts',
  'src/main/utils/map-with-concurrency.ts',
  'src/shared/domain/session-host-refusals.ts',
  'src/shared/schema.ts',
  'src/shared/types/brand.ts',
  'src/shared/utils/git-patch-paths.ts',
  'src/shared/utils/node-error.ts',
  'src/shared/utils/worktree.ts',
] as const

/** The packages the handoff and the worktree actions import, all of which the main bundle holds. */
export const WORKSPACE_HANDOFF_PEER_PACKAGES = [
  '@openwaggle/ts-match',
  'effect/Effect',
  'effect/FileSystem',
  'effect/Option',
] as const

export type WorkspaceHandoffPeer =
  | (typeof WORKSPACE_HANDOFF_PEER_SOURCES)[number]
  | (typeof WORKSPACE_HANDOFF_PEER_PACKAGES)[number]

/** Each peer's module, as the main bundle imported it. */
export type WorkspaceHandoffPeers = Readonly<Record<WorkspaceHandoffPeer, object>>
