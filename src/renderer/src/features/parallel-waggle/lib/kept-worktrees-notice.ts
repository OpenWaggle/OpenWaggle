/** What Keep did to the other members' worktrees, as the Host answered it. */
interface KeepWorktreeTally {
  readonly kept: number
  readonly keptReasons: readonly string[]
}

/**
 * The calm sentence for worktrees that stayed on disk although the person asked to remove them
 * (ADR 0100), naming why; null when none stayed.
 */
export function keptWorktreesNotice(worktrees: KeepWorktreeTally) {
  if (worktrees.kept === 0) return null
  const reasons = [...new Set(worktrees.keptReasons)].join(' ')
  const lead =
    worktrees.kept === 1
      ? '1 worktree was kept on disk.'
      : `${String(worktrees.kept)} worktrees were kept on disk.`
  return reasons === '' ? lead : `${lead} ${reasons}`
}
