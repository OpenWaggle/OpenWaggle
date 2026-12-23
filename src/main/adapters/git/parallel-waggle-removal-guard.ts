/**
 * What a Parallel Waggle snapshot cannot hold, so that Keep does not force a worktree away over
 * it (ADR 0060, ADR 0100). A snapshot is the worktree's files as a tree; it holds neither the
 * edits of a file Git is told not to look at, nor a submodule's own commits and edits, nor a Git
 * repository of its own inside the worktree. Forcing the removal after one would delete them. The
 * checks are the ones removal and the workspace handoff already make, not new ones.
 */
import { loadWorkspaceHandoff } from './workspace-handoff-module'

const UNREADABLE_WORKTREE =
  'The worktree could not be checked for work a snapshot does not hold, so it was kept.'

/** Why a snapshotted worktree must stay on disk, or null when removing it loses nothing. */
export async function snapshotRemovalBlocker(workingPath: string) {
  try {
    const { editedFlaggedFilesOfIndex, submoduleRemovalRefusal, untrackedRepository } =
      await loadWorkspaceHandoff()
    const [hidden] = await editedFlaggedFilesOfIndex(workingPath)
    if (hidden !== undefined) {
      return `${hidden.path} is marked skip-worktree or assume-unchanged and has edits a snapshot does not hold.`
    }
    const untrackedRepo = await untrackedRepository(workingPath)
    if (untrackedRepo !== null) {
      return `Folder ${untrackedRepo} holds a Git repository of its own that a snapshot does not hold.`
    }
    return await submoduleRemovalRefusal(workingPath)
  } catch {
    return UNREADABLE_WORKTREE
  }
}
