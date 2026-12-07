import { hostHandle } from '../typed-ipc'

export function registerGitWorktreeHandlers() {
  hostHandle('git:worktrees:list')
  // Read-only and cheap, so the composer can gate a send on a recorded worktree that vanished.
  hostHandle('git:worktrees:check')

  hostHandle('git:worktrees:create')

  hostHandle('git:worktrees:remove')

  // Settings > Worktrees across every project (ADR 0060).
  hostHandle('worktrees:inventory')
  hostHandle('worktrees:measure')
  hostHandle('worktrees:archive-and-remove')
  hostHandle('worktrees:automatic-removal-log')
  hostHandle('worktrees:acknowledge-automatic-removal')
}
