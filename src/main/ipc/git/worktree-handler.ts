import { noticeTerminalsInDoubtRefusal } from '../../desktop-native-admission'
import { hostHandle } from '../typed-ipc'

/** A removal the Host may refuse for terminals in doubt shows the paused-tools notice again. */
const removal = { onRemoteFailure: noticeTerminalsInDoubtRefusal }

export function registerGitWorktreeHandlers() {
  hostHandle('git:worktrees:list')
  // Read-only and cheap, so the composer can gate a send on a recorded worktree that vanished.
  hostHandle('git:worktrees:check')

  hostHandle('git:worktrees:create')

  hostHandle('git:worktrees:remove', removal)

  // Settings > Worktrees across every project (ADR 0060).
  hostHandle('worktrees:inventory')
  hostHandle('worktrees:measure')
  hostHandle('worktrees:archive-and-remove', removal)
  hostHandle('worktrees:automatic-removal-log')
  hostHandle('worktrees:acknowledge-automatic-removal')
}
