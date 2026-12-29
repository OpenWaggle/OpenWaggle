/**
 * What the main bundle calls of the Workspace handoff (workspace-handoff-module-file.ts), and of
 * the Hive's worktree actions it carries. In a built app this is the emitted file's code, loaded on
 * first use; anywhere else, such as in a test, workspace-handoff-module.ts imports it itself.
 */
export {
  listProjectWorktrees,
  recreateSessionWorktree,
  removeProjectWorktree,
} from '../../application/session-worktree-actions'
export { gitSessionWorkspaceHandoffService } from '../git-session-workspace-handoff-operations'
export { editedFlaggedFilesOfIndex } from './workspace-handoff-flagged-files'
export { snapshotCommit, workspaceTrees } from './workspace-handoff-git'
export { captureNewWorkspaceSeed } from './session-workspace-handoff-preparation'
export {
  applyWorkspaceHandoffSeed,
  releaseWorkspaceHandoffSeed,
} from './workspace-handoff-snapshot'
export { applyHandoffToNewWorktree } from './worktree-handoff-birth'
export { giveNewWorktreeLfsBytes } from './worktree-lfs-bytes'
export {
  checkWorktreeRemoval,
  keptWorkRefusal,
  submoduleRemovalRefusal,
} from './worktree-submodules'
export { untrackedRepository } from './worktree-untracked-repository'
