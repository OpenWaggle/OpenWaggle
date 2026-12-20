import type { SessionRunStopper } from './session-run-activity'

/**
 * Turn diff types (WS7, ADR 0011): per-turn worktree checkpoints and the diffs
 * computed from them. Kept separate from Pi session (conversation) snapshots.
 */

export interface TurnDiffFileSummary {
  readonly path: string
  readonly additions: number
  readonly deletions: number
  /**
   * A binary file, counted +0 -0 as `--numstat` counts it (`- -`). Read from the stored patch each
   * time, as the Turns tab reads it, so a Turn recorded before this field existed has it too.
   */
  readonly binary?: true
}

export interface TurnDiff {
  readonly turnId: string
  readonly diff: string
  readonly files: readonly TurnDiffFileSummary[]
  readonly insertions: number
  readonly deletions: number
}

export interface TurnCheckpointSummary {
  readonly turnId: string
  readonly turnIndex: number
  readonly createdAt: number
  /** When the turn's run started (epoch ms); enables "Worked for Xs" fold labels (ADR 0034). */
  readonly startedAt?: number | null
  readonly insertions: number
  readonly deletions: number
  /** Persisted assistant node id this turn's diff is anchored to (transcript reveal). */
  readonly anchorNodeId?: string | null
  /** Who stopped the turn's Run, when it was interrupted and the Host knows by whom (#667). */
  readonly stoppedBy?: SessionRunStopper
}
