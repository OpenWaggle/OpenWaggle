import { invoke } from './electron-transport'

/** Worktree listing, creation and removal, and Settings > Worktrees (ADR 0060). */
export const worktreesApi = {
  listGitWorktrees: invoke('git:worktrees:list'),
  createGitWorktree: invoke('git:worktrees:create'),
  removeGitWorktree: invoke('git:worktrees:remove'),
  checkSessionWorktree: invoke('git:worktrees:check'),
  getWorktreeInventory: invoke('worktrees:inventory'),
  measureWorktree: invoke('worktrees:measure'),
  archiveAndRemoveWorktree: invoke('worktrees:archive-and-remove'),
  getAutomaticWorktreeRemovalLog: invoke('worktrees:automatic-removal-log'),
  acknowledgeAutomaticWorktreeRemoval: invoke('worktrees:acknowledge-automatic-removal'),
  claimKeptWorktreeNotices: invoke('sessions:claim-kept-worktree-notices'),
  acknowledgeKeptWorktreeNotices: invoke('sessions:acknowledge-kept-worktree-notices'),
}
