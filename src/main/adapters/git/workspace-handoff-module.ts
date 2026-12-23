import { parseJsonUnknown, Schema, safeDecodeUnknown } from '@shared/schema'
import { isObjectValue } from '@shared/utils/object-shape'
import * as gitPatchPaths from '@shared/utils/git-patch-paths'
import * as nodeError from '@shared/utils/node-error'
import * as worktree from '@shared/utils/worktree'
import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import * as logger from '../../logger'
import * as handoffPort from '../../ports/session-workspace-handoff-service'
import * as gitMutationBounds from '../../services/git/git-mutation-bounds'
import * as mutationLock from '../../services/git/mutation-lock'
import * as mutationLockFile from '../../services/git/mutation-lock-file'
import * as processStart from '../../services/git/process-start'
import * as sessionWorktreePath from '../../services/git/session-worktree-path'
import { lazyModule } from '../../utils/lazy-module'
import {
  type MainLazyModuleFileRuntime,
  NODE_MAIN_LAZY_MODULE_FILE_RUNTIME,
  requireMainLazyModuleFile,
} from '../../utils/main-lazy-module-file'
import * as mapWithConcurrency from '../../utils/map-with-concurrency'
import * as hashing from '../platform/hashing'
import * as platformInfo from '../platform/platform-info'
import * as platformFileErrors from '../../platform/platform-file-errors'
import * as platformServices from '../../platform/platform-services'
import * as gitChildHooks from './git-child-hooks'
import * as commitIdentity from './openwaggle-commit-identity'
import * as owningProjectPath from './owning-project-path'
import * as platformFiles from './platform-files'
import * as runGit from './run-git'
import * as streamGit from './stream-git'
import type * as WorkspaceHandoffApiModule from './workspace-handoff-api'
import * as lfsDownloads from './workspace-handoff-lfs-downloads'
import {
  WORKSPACE_HANDOFF_MODULE_FILE_NAME,
  type WorkspaceHandoffPeers,
} from './workspace-handoff-module-file'
import * as worktreeFailures from './worktree-failures'
import * as worktreeGit from './worktree-git'
import * as worktreeSessionLock from './worktree-session-lock'

declare const __OW_MAIN_LAZY_MODULES__: boolean | undefined

/** What the main bundle calls of the Workspace handoff (workspace-handoff-api.ts). */
export type WorkspaceHandoffApi = typeof WorkspaceHandoffApiModule

/** What the emitted file exports (workspace-handoff-module-entry.ts). */
interface WorkspaceHandoffModule {
  readonly loadWorkspaceHandoff: (peers: WorkspaceHandoffPeers) => Promise<WorkspaceHandoffApi>
}

/**
 * The main bundle's own modules the emitted file imports (workspace-handoff-module-file.ts): the
 * Git mutation lock and its bounds, the logger, the Git runners and the rest, handed over so the
 * handoff takes the same lock as every other Git mutation in the process.
 */
const WORKSPACE_HANDOFF_PEERS: WorkspaceHandoffPeers = {
  'src/main/adapters/git/git-child-hooks.ts': gitChildHooks,
  'src/main/adapters/git/openwaggle-commit-identity.ts': commitIdentity,
  'src/main/adapters/git/owning-project-path.ts': owningProjectPath,
  'src/main/adapters/git/platform-files.ts': platformFiles,
  'src/main/adapters/git/run-git.ts': runGit,
  'src/main/adapters/git/stream-git.ts': streamGit,
  'src/main/adapters/git/workspace-handoff-lfs-downloads.ts': lfsDownloads,
  'src/main/adapters/git/worktree-failures.ts': worktreeFailures,
  'src/main/adapters/git/worktree-git.ts': worktreeGit,
  'src/main/adapters/git/worktree-session-lock.ts': worktreeSessionLock,
  'src/main/adapters/platform/hashing.ts': hashing,
  'src/main/adapters/platform/platform-info.ts': platformInfo,
  'src/main/logger.ts': logger,
  'src/main/platform/platform-file-errors.ts': platformFileErrors,
  'src/main/platform/platform-services.ts': platformServices,
  'src/main/ports/session-workspace-handoff-service.ts': handoffPort,
  'src/main/services/git/git-mutation-bounds.ts': gitMutationBounds,
  'src/main/services/git/mutation-lock-file.ts': mutationLockFile,
  'src/main/services/git/mutation-lock.ts': mutationLock,
  'src/main/services/git/process-start.ts': processStart,
  'src/main/services/git/session-worktree-path.ts': sessionWorktreePath,
  'src/main/utils/map-with-concurrency.ts': mapWithConcurrency,
  'src/shared/schema.ts': {
    parseJsonUnknown,
    safeDecodeUnknown,
    Schema: {
      Array: Schema.Array,
      Boolean: Schema.Boolean,
      decodeUnknownOption: Schema.decodeUnknownOption,
      Literal: Schema.Literal,
      NullOr: Schema.NullOr,
      Number: Schema.Number,
      optionalKey: Schema.optionalKey,
      String: Schema.String,
      Struct: Schema.Struct,
    },
  },
  'src/shared/utils/git-patch-paths.ts': gitPatchPaths,
  'src/shared/utils/node-error.ts': nodeError,
  'src/shared/utils/worktree.ts': worktree,
  'effect/Effect': {
    andThen: Effect.andThen,
    as: Effect.as,
    asVoid: Effect.asVoid,
    flatMap: Effect.flatMap,
    forEach: Effect.forEach,
    gen: Effect.gen,
    ignore: Effect.ignore,
    map: Effect.map,
    orElseSucceed: Effect.orElseSucceed,
    promise: Effect.promise,
    succeed: Effect.succeed,
    tapError: Effect.tapError,
    tryPromise: Effect.tryPromise,
    void: Effect.void,
  },
  'effect/Option': {
    getOrElse: Option.getOrElse,
    getOrUndefined: Option.getOrUndefined,
    match: Option.match,
  },
}

function isWorkspaceHandoffModule(value: unknown): value is WorkspaceHandoffModule {
  return (
    isObjectValue(value) &&
    'loadWorkspaceHandoff' in value &&
    typeof value.loadWorkspaceHandoff === 'function'
  )
}

/**
 * What a worktree removal check answers when the handoff module, which holds the checks, cannot be
 * loaded: the worktree is kept, as one whose submodules cannot be read is.
 */
export const WORKTREE_CHECKS_UNAVAILABLE =
  'Its work could not be checked, because OpenWaggle could not load its worktree checks, so removing it could lose work. Reinstall OpenWaggle if this keeps happening.'

/** What a Workspace handoff answers when the handoff module cannot be loaded: nothing moved. */
export const WORKSPACE_HANDOFF_UNAVAILABLE =
  "OpenWaggle could not load the code that moves a Session's work to another checkout, so nothing was moved. Reinstall OpenWaggle if this keeps happening."

/** The emitted file, beside the main bundle. */
function builtFile() {
  return platformServices.platformPath().join(__dirname, WORKSPACE_HANDOFF_MODULE_FILE_NAME)
}

/**
 * Loads the emitted Workspace handoff module from beside the main bundle, writing its compile
 * cache entry after the load (main-lazy-module-file.ts), and hands it the peers.
 */
export async function loadWorkspaceHandoffModule(
  file: string = builtFile(),
  runtime: MainLazyModuleFileRuntime = NODE_MAIN_LAZY_MODULE_FILE_RUNTIME,
) {
  const loaded = requireMainLazyModuleFile(
    file,
    { name: 'Workspace handoff module', is: isWorkspaceHandoffModule },
    runtime,
  )
  return loaded.loadWorkspaceHandoff(WORKSPACE_HANDOFF_PEERS)
}

/**
 * The Workspace handoff, loaded on its first use: a handoff, a worktree birth that carries one or
 * needs LFS bytes, or a worktree removal check. A built app keeps it in a file of its own beside
 * the main bundle, so no process reads or compiles it at startup; the build sets
 * `__OW_MAIN_LAZY_MODULES__` and so drops the import below, and with it the handoff, from the main
 * bundle. Anything else that runs this source, such as a test, imports the module the file is built
 * from. A load that fails rejects and is tried again on the next call.
 */
export const loadWorkspaceHandoff = lazyModule<WorkspaceHandoffApi>(async () =>
  typeof __OW_MAIN_LAZY_MODULES__ === 'undefined'
    ? import('./workspace-handoff-api')
    : loadWorkspaceHandoffModule(),
)
