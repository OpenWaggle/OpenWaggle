import type { SessionId } from '@shared/types/brand'

/** How a member's latest Run ended, or that it has none yet or is still going. */
export type ParallelWaggleRunFact = 'none' | 'active' | 'completed' | 'failed' | 'stopped'

export interface ParallelWaggleSessionFacts {
  readonly sessionId: SessionId
  readonly archived: boolean
  readonly title: string
  /** The member's managed worktree once it exists, else null. */
  readonly worktreePath: string | null
  /**
   * The worktree is made and checked out (its Workspace is `ready`). Its path is planned before
   * `git worktree add` runs, so a folder that exists is not yet one to measure: a half-checked-out
   * tree reads as every file deleted.
   */
  readonly worktreeReady: boolean
  readonly run: ParallelWaggleRunFact
  readonly activeRunId: string | null
  /**
   * The Session holds a message. A Run that failed before the first one (a worktree whose
   * Workspace setup awaits the person, say) left the prompt unsent, and may be started again.
   */
  readonly hasMessages: boolean
  /** A question or an approval waits on the person. */
  readonly pendingInteraction: boolean
  /** A Hive Worker the Session spawned is still running. */
  readonly descendantRunActive: boolean
  /** When the first Run started; null before it. */
  readonly startedAt: number | null
  /** How long the settled Runs took, or null before any settled. */
  readonly durationMs: number | null
  /** Pi's id for the Session, which its usage records carry. */
  readonly piSessionId: string | null
  readonly updatedAt: number
}

/** Its first Run failed and the Session never held a message: the prompt was not sent. */
export function isUnstarted(facts: ParallelWaggleSessionFacts | null) {
  return facts !== null && facts.run === 'failed' && !facts.hasMessages
}
