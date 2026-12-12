import type { WorktreeInventoryEntry } from '@shared/types/worktree-inventory'

function hasAttention(
  entry: WorktreeInventoryEntry,
  kind: WorktreeInventoryEntry['attention'][number]['kind'],
) {
  return entry.attention.some((attention) => attention.kind === kind)
}

/**
 * The forced removal a row offers: discarding changes, ignoring Git's lock, or both. A locked
 * worktree whose changes Git could not report may have some, so it is offered as a discard. Work
 * in a submodule is a discard too: Remove without force refuses it.
 */
export function forcedRemoval(entry: WorktreeInventoryEntry) {
  const ignoresLock = hasAttention(entry, 'locked')
  const submoduleWork = entry.attention.find((attention) => attention.kind === 'submodule-work')
  const discardsChanges =
    hasAttention(entry, 'uncommitted-changes') ||
    submoduleWork !== undefined ||
    (ignoresLock && entry.uncommittedChangeCount === null)
  return {
    force: discardsChanges || ignoresLock,
    discardsChanges,
    ignoresLock,
    ...(submoduleWork ? { submoduleWork: submoduleWork.message } : {}),
  }
}

export function forcedLabel(forced: ReturnType<typeof forcedRemoval>) {
  if (forced.discardsChanges) return 'Discard & remove'
  return forced.ignoresLock ? 'Unlock & remove' : 'Remove'
}
