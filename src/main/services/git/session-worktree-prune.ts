import { pathExists, pathNotFound } from '../../adapters/git/platform-files'
import { failureMessage } from '../../platform/platform-file-errors'
import { removeGitWorktree, validateGitWorktreeRemoval } from '../../adapters/git/worktree'
import { createLogger } from '../../logger'
import {
  getOrphanedWorktreePathForSession,
  normalizeWorktreePath,
  type SessionWorktreeRef,
} from './worktree-cleanup'

const logger = createLogger('session-worktree-prune')

export interface PruneSessionWorktreeDeps {
  readonly removeWorktree?: typeof removeGitWorktree
  /**
   * Forgets the worktree's Workspace and leaves its folder alone, answering false when the Host
   * refuses (its Workspace is changing). Without it nothing but the binding is forgotten.
   */
  readonly forgetWorktree?: (projectPath: string, worktreePath: string) => Promise<boolean>
  /**
   * Journals the worktree folder kept (#634), or null for none. Called before the Workspace is
   * forgotten, so a deletion that stops afterwards still names the folder when it finishes.
   */
  readonly recordKeptWorktree?: (worktreePath: string | null) => Promise<void>
  readonly listWorktreeRefs: () => Promise<readonly SessionWorktreeRef[]>
  readonly clearWorktree: (sessionId: string) => Promise<void>
}

export type PruneSessionWorktreeResult =
  | {
      readonly status: 'ready-for-deletion'
      /**
       * The worktree folder left on disk because its project folder no longer exists (#634):
       * Git cannot say what it holds, so it is never removed, and the person is told where it is.
       */
      readonly keptWorktreePath?: string
    }
  | {
      readonly status: 'retained'
      readonly reason: 'worktree-removal-refused' | 'workspace-reference-missing' | 'cleanup-failed'
    }

/**
 * Death path for a Session worktree (ADR 0010): remove the worktree only when no
 * other session shares it (orphan guard), then clear the binding and prune Turn
 * checkpoints. Store access is injected so this stays within the git module's
 * boundary. A refusal is returned to the caller so Session deletion can preserve
 * the durable Session and Workspace binding that keep the worktree discoverable.
 */
export async function pruneSessionWorktree(
  input: {
    readonly sessionId: string
    readonly projectPath: string | null
    readonly worktreePath: string | null
    /**
     * Why the session is being pruned.
     *
     * Archiving is reversible - `unarchive` exists and only flips a flag - so it must not destroy
     * anything that cannot come back. Turn checkpoints and their anchor refs were deleted for both
     * reasons, so an archived session returned with its whole turn-diff history gone and its snapshot
     * objects unpinned. Only a delete removes them.
     */
    readonly reason: 'delete' | 'archive'
    /** Host-loss recovery may encounter a worktree removed before its durable phase advanced. */
    readonly allowMissingWorktree?: boolean
    /** Durable deletion removes the Session binding before filesystem cleanup begins. */
    readonly allowMissingWorkspaceReference?: boolean
    /** Check removal safety without changing Git or SQLite state. */
    readonly validateOnly?: boolean
  },
  deps: PruneSessionWorktreeDeps,
) {
  try {
    const worktreePath = input.worktreePath?.trim()
    if (!worktreePath || !input.projectPath) {
      return { status: 'ready-for-deletion' } satisfies PruneSessionWorktreeResult
    }

    /*
     * Archiving keeps the worktree.
     *
     * `git worktree remove` refuses on modified or untracked content, but *ignored* content is not
     * dirty: it is deleted with the directory. Everything the user's own tooling put there and git was
     * told to ignore - `.env`, `node_modules`, build caches - was destroyed by an action that is
     * reversible, and recreating the tree from its branch cannot bring any of it back. Unarchiving
     * therefore has to find the tree still there; birth adopts it on the next send. A worktree that is
     * genuinely unwanted can be removed in Settings.
     */
    if (input.reason === 'archive') {
      return { status: 'ready-for-deletion' } satisfies PruneSessionWorktreeResult
    }

    const refs = await deps.listWorktreeRefs()
    const hasTargetReference = refs.some((ref) => ref.sessionId === input.sessionId)
    if (!hasTargetReference && !input.allowMissingWorkspaceReference) {
      return {
        status: 'retained',
        reason: 'workspace-reference-missing',
      } satisfies PruneSessionWorktreeResult
    }
    const orphaned = orphanedWorktreePath(refs, input.sessionId, worktreePath, hasTargetReference)
    if (orphaned && (await pathNotFound(input.projectPath))) {
      return await keepWorktreeOfMissingProject(
        {
          projectPath: input.projectPath,
          sessionId: input.sessionId,
          validateOnly: input.validateOnly === true,
        },
        orphaned,
        deps,
      )
    }
    const removalFailed = orphaned
      ? await removalFailedFor(
          input.projectPath,
          orphaned,
          input.allowMissingWorktree === true,
          input.validateOnly === true,
          deps.removeWorktree ?? removeGitWorktree,
        )
      : false
    if (removalFailed) {
      return {
        status: 'retained',
        reason: 'worktree-removal-refused',
      } satisfies PruneSessionWorktreeResult
    }
    if (!input.validateOnly) await deps.clearWorktree(input.sessionId)
    return { status: 'ready-for-deletion' } satisfies PruneSessionWorktreeResult
  } catch (error) {
    logger.warn('Failed to prune Session worktree', { error: String(error) })
    return { status: 'retained', reason: 'cleanup-failed' } satisfies PruneSessionWorktreeResult
  }
}

/** The worktree to remove: none while another Session still works in it (orphan guard). */
function orphanedWorktreePath(
  refs: readonly SessionWorktreeRef[],
  sessionId: string,
  worktreePath: string,
  hasTargetReference: boolean,
) {
  if (hasTargetReference) return getOrphanedWorktreePathForSession(refs, sessionId)
  const normalized = normalizeWorktreePath(worktreePath)
  return refs.some((ref) => normalizeWorktreePath(ref.worktreePath) === normalized)
    ? null
    : normalized
}

/**
 * A deleted Session's worktree whose project folder no longer exists (moved, deleted, or on a
 * drive that is not there). Git cannot check the worktree without its repository, and removing it
 * unchecked could destroy work, so the folder stays exactly as it is. The deletion goes on: the
 * Workspace is forgotten, and the folder, if it is still there, is named for the person to delete
 * once they have looked at it (ADR 0010).
 */
async function keepWorktreeOfMissingProject(
  input: {
    readonly projectPath: string
    readonly sessionId: string
    readonly validateOnly: boolean
  },
  worktreePath: string,
  deps: PruneSessionWorktreeDeps,
) {
  if (input.validateOnly) {
    return { status: 'ready-for-deletion' } satisfies PruneSessionWorktreeResult
  }
  await deps.recordKeptWorktree?.(worktreePath)
  if (deps.forgetWorktree && !(await deps.forgetWorktree(input.projectPath, worktreePath))) {
    return {
      status: 'retained',
      reason: 'worktree-removal-refused',
    } satisfies PruneSessionWorktreeResult
  }
  await deps.clearWorktree(input.sessionId)
  const kept = await folderMayExist(worktreePath)
  if (!kept) await deps.recordKeptWorktree?.(null)
  logger.warn('Kept the worktree of a deleted Session whose project folder no longer exists', {
    sessionId: input.sessionId,
    projectPath: input.projectPath,
    worktreePath,
    kept,
  })
  return (
    kept
      ? { status: 'ready-for-deletion', keptWorktreePath: worktreePath }
      : { status: 'ready-for-deletion' }
  ) satisfies PruneSessionWorktreeResult
}

/**
 * Whether a folder may be at `folder`: only `NotFound` says it is not. One that is there but may
 * not be read, or a link to nothing, is still named, so the person can look at it.
 */
async function folderMayExist(folder: string) {
  try {
    return !(await pathNotFound(folder))
  } catch (error) {
    logger.warn('Could not tell whether a kept worktree folder is there; naming it', {
      folder,
      error: failureMessage(error),
    })
    return true
  }
}

/**
 * Remove the worktree, reporting whether the removal failed.
 *
 * Removal is deliberately not forced, so git refuses a worktree holding uncommitted work. The
 * caller keeps the binding in that case: clearing it anyway left the user's work on disk in a
 * directory the app had just forgotten about, with nothing in the UI pointing at it.
 */
async function removalFailedFor(
  projectPath: string,
  worktreePath: string,
  allowMissingWorktree: boolean,
  validateOnly: boolean,
  removeWorktree: typeof removeGitWorktree,
) {
  const result = await (validateOnly ? validateGitWorktreeRemoval : removeWorktree)(projectPath, {
    path: worktreePath,
  })
  if (result.ok) return false
  if (result.code === 'not-found' && (allowMissingWorktree || !(await pathExists(worktreePath)))) {
    // Settings may have removed an archived Session's worktree (ADR 0060); nothing is left to keep.
    return false
  }

  logger.warn('Kept the Session worktree binding because removal failed', {
    code: result.code,
    message: result.message,
  })
  return true
}
