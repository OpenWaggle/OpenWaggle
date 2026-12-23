/**
 * The Workspace handoff's place in a built app. Moving a Session's work to another checkout
 * (session-workspace-handoff-preparation.ts, worktree-handoff-birth.ts), and the submodule and LFS
 * checks worktree birth and removal share with it (worktree-submodules.ts, worktree-lfs-bytes.ts),
 * are about 50 modules no process needs at startup. The main build keeps them out of the main
 * bundle, which the desktop app, the Session Host and every CLI command read and compile at
 * startup, and emits them to this file beside it (scripts/vite/workspace-handoff-lazy-module.ts).
 * The first handoff, worktree birth or removal check requires it (workspace-handoff-module.ts).
 *
 * The build scripts import this module, so it imports nothing.
 */
export const WORKSPACE_HANDOFF_MODULE_FILE_NAME = 'workspace-handoff-module.js'

/**
 * The main bundle's source modules the handoff imports, by their path from the checkout. The
 * emitted file holds none of them: the main bundle hands its own over when it loads the file, so a
 * process has one Git mutation lock, one set of mutation bounds and one logger, whichever code
 * takes them (`check:main-bundle` fails the file if it holds any module a main chunk holds).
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
  'src/main/logger.ts',
  'src/main/platform/platform-file-errors.ts',
  'src/main/platform/platform-services.ts',
  'src/main/ports/session-workspace-handoff-service.ts',
  'src/main/services/git/git-mutation-bounds.ts',
  'src/main/services/git/mutation-lock-file.ts',
  'src/main/services/git/mutation-lock.ts',
  'src/main/services/git/process-start.ts',
  'src/main/services/git/session-worktree-path.ts',
  'src/main/utils/map-with-concurrency.ts',
  'src/shared/schema.ts',
  'src/shared/utils/git-patch-paths.ts',
  'src/shared/utils/node-error.ts',
  'src/shared/utils/worktree.ts',
] as const

/** The packages the handoff imports, all of which the main bundle holds. */
export const WORKSPACE_HANDOFF_PEER_PACKAGES = ['effect/Effect', 'effect/Option'] as const

export type WorkspaceHandoffPeer =
  | (typeof WORKSPACE_HANDOFF_PEER_SOURCES)[number]
  | (typeof WORKSPACE_HANDOFF_PEER_PACKAGES)[number]

/** Each peer's module, as the main bundle imported it. */
export type WorkspaceHandoffPeers = Readonly<Record<WorkspaceHandoffPeer, object>>
