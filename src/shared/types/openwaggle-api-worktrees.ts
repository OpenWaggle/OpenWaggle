import type { IpcInvokeMethod } from './ipc-api-methods'

/** Renderer-facing Settings > Worktrees API (ADR 0060). */
export interface OpenWaggleWorktreesApi {
  getWorktreeInventory: IpcInvokeMethod<'worktrees:inventory'>
  measureWorktree: IpcInvokeMethod<'worktrees:measure'>
  archiveAndRemoveWorktree: IpcInvokeMethod<'worktrees:archive-and-remove'>
  getAutomaticWorktreeRemovalLog: IpcInvokeMethod<'worktrees:automatic-removal-log'>
  /** True when this call announced the run; another window may have announced it first. */
  acknowledgeAutomaticWorktreeRemoval: IpcInvokeMethod<'worktrees:acknowledge-automatic-removal'>
  /**
   * The worktrees Session deletion recovery kept because their project folder is gone (#634),
   * claimed by one window at a time.
   */
  claimKeptWorktreeNotices: IpcInvokeMethod<'sessions:claim-kept-worktree-notices'>
  /** The window named the worktrees of a claim; until then they may go to another window. */
  acknowledgeKeptWorktreeNotices: IpcInvokeMethod<'sessions:acknowledge-kept-worktree-notices'>
}
