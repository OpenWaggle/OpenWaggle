/** Two items join without a list comma. */
const PAIR_LENGTH = 2
const WORKTREE_ACTIONS = ['worktrees_list', 'worktree_remove', 'worktree_recreate'] as const

function listed(actions: readonly string[]) {
  if (actions.length <= PAIR_LENGTH) return actions.join(' and ')
  return `${actions.slice(0, -1).join(', ')}, and ${actions.at(-1)}`
}

/**
 * Session worktrees go through the Session Host's checks: a raw `git worktree remove` once
 * deleted the worktree of a live Queen. Names only the worktree actions the grant permits.
 */
export function sessionsToolWorktreeGuideline(permits: (action: string) => boolean) {
  const actions = WORKTREE_ACTIONS.filter(permits)
  if (actions.length === 0) return undefined
  return [
    `For Session worktrees use ${listed(actions)}, never git worktree remove, git worktree prune or rm: those skip the Session Host's checks that no Session needs the worktree.`,
    permits('worktree_remove')
      ? 'worktree_remove removes only a worktree worktrees_list shows as safe, never with force; otherwise it names why it kept it.'
      : '',
    permits('worktree_recreate')
      ? "worktree_recreate makes a Session's missing worktree again on its own branch, and refuses, changing nothing, when anything is at its path."
      : '',
  ]
    .filter(Boolean)
    .join(' ')
}
