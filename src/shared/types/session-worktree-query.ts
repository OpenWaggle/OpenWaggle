import type { WorktreeAttention, WorktreeInventoryGroup } from './worktree-inventory'
import type { WorktreeRemovalBlocker } from './worktree-usage'

/** A Session working in a listed worktree. */
export interface WorktreesListSession {
  readonly sessionId: string
  readonly title: string
  readonly archived: boolean
  readonly running: boolean
}

/** One worktree of `worktrees-list`, as Settings > Worktrees classifies it (ADR 0060). */
export interface WorktreesListEntry {
  readonly path: string
  readonly branch: string | null
  /** `safe`: Safe to remove. `decide`: Needs a decision. `in-use`: In use. */
  readonly group: WorktreeInventoryGroup
  /** What a removal would end or lose; empty for one that is safe to remove. */
  readonly attention: readonly WorktreeAttention[]
  /** What stops a removal outright: a Run, a terminal, a Project Action, the open project. */
  readonly blockers: readonly WorktreeRemovalBlocker[]
  /** `attention` and `blockers` as sentences. */
  readonly reasons: readonly string[]
  readonly sessions: readonly WorktreesListSession[]
  readonly uncommittedChangeCount: number | null
  readonly unpublishedCommitCount: number | null
  /** Reclaimable space the Host has already measured; absent when it has not. */
  readonly reclaimableBytes?: number
}

export interface WorktreesListQueryOutcome {
  readonly operation: 'worktrees-list'
  readonly projectPath: string
  readonly worktrees: readonly WorktreesListEntry[]
  /** Projects or checks the inventory could not read; the rest of the list is still accurate. */
  readonly problems: readonly string[]
  /** When the Host computed the inventory it answered from (epoch milliseconds). */
  readonly checkedAt?: number
}
