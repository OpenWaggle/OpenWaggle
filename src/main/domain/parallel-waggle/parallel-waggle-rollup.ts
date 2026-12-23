/**
 * The rules that turn a member Session's facts into the state a Parallel Waggle shows, roll the
 * states up into the group's status, and decide whether a Fusion runs in `answers` or `code` mode
 * and whether the automatic Fusion may start (ADR 0100, docs/specs/parallel-waggle.md). Pure: the
 * group service reads the facts and acts on the answers.
 */
import {
  MIN_ATTEMPTS_PER_GROUP,
  PARALLEL_WAGGLE_PROMPT_EXCERPT_MAX_LENGTH,
} from '@shared/constants/parallel-waggle'
import type {
  ParallelWaggleDiffStats,
  ParallelWaggleMemberState,
  ParallelWaggleWorkspaceMode,
} from '@shared/types/parallel-waggle'
import type { ParallelWaggleSessionFacts } from './parallel-waggle-session-facts'

/** A member is finished when it is not preparing, running or waiting on the person. */
export function isFinishedState(state: ParallelWaggleMemberState) {
  return state === 'done' || state === 'failed' || state === 'stopped'
}

/**
 * The state of a member from its Session. A Session that has not started a Run is `preparing`
 * (its worktree is made as its first Run starts), one waiting on the person is `needs-you`, one
 * with a Run, or a Hive Worker still running, is `running`. Otherwise its latest Run decides.
 */
export function memberStateFromFacts(
  facts: Pick<
    ParallelWaggleSessionFacts,
    'run' | 'pendingInteraction' | 'descendantRunActive'
  > | null,
) {
  if (facts === null) return 'preparing' as const
  if (facts.pendingInteraction) return 'needs-you' as const
  if (facts.run === 'active' || facts.descendantRunActive) return 'running' as const
  if (facts.run === 'none') return 'preparing' as const
  if (facts.run === 'completed') return 'done' as const
  return facts.run === 'failed' ? ('failed' as const) : ('stopped' as const)
}

/**
 * The group's status: `needs-you` when any member waits on the person, else `running` when any is
 * preparing or running, else `done` when at least one finished, else `failed`.
 */
export function rollUpGroupStatus(states: readonly ParallelWaggleMemberState[]) {
  if (states.includes('needs-you')) return 'needs-you' as const
  if (states.includes('preparing') || states.includes('running')) return 'running' as const
  return states.includes('done') ? ('done' as const) : ('failed' as const)
}

const TITLE_MAX_LENGTH = 80

/** The group's title when the person gave none: the prompt's first line, cut. */
export function groupTitleFromPrompt(prompt: string, hasAttachments: boolean) {
  const firstLine = prompt
    .split('\n')
    .map((line) => line.trim())
    .find((line) => line.length > 0)
  if (firstLine === undefined) return hasAttachments ? 'Attached files' : 'Parallel Waggle'
  return firstLine.length <= TITLE_MAX_LENGTH
    ? firstLine
    : `${firstLine.slice(0, TITLE_MAX_LENGTH - 1).trimEnd()}…`
}

/** The prompt as a card's excerpt: whitespace kept, cut to the contract's bound. */
export function promptExcerpt(prompt: string) {
  return prompt.length <= PARALLEL_WAGGLE_PROMPT_EXCERPT_MAX_LENGTH
    ? prompt
    : `${prompt.slice(0, PARALLEL_WAGGLE_PROMPT_EXCERPT_MAX_LENGTH - 1).trimEnd()}…`
}

export interface FusionModeInput {
  /** Null for a Chat. */
  readonly projectPath: string | null
  /** Null when the project is not a Git repository. */
  readonly baseCommit: string | null
  readonly workspace: ParallelWaggleWorkspaceMode
  /** The diff of each selected member, null when not measurable. */
  readonly selectedDiffs: readonly (ParallelWaggleDiffStats | null)[]
}

/**
 * Answers mode for a Chat, a folder outside Git, Attempts that shared one folder, and Attempts
 * that changed no files. Code mode otherwise: some selected Attempt changed files in its own
 * worktree, so the Fusion merges them in a fresh worktree.
 */
export function fusionModeFor(input: FusionModeInput) {
  if (input.projectPath === null || input.baseCommit === null) return 'answers' as const
  if (input.workspace === 'shared-folder') return 'answers' as const
  return input.selectedDiffs.some((diff) => diff !== null && diff.files > 0)
    ? ('code' as const)
    : ('answers' as const)
}

/**
 * Whether the automatic Fusion may start: every Attempt is finished, and that includes the Hive
 * Workers each one spawned (`running` covers them). It fuses the Attempts that are done; with
 * fewer than two there is nothing to compare.
 */
export function automaticFusionDecision(attemptStates: readonly ParallelWaggleMemberState[]) {
  if (attemptStates.length === 0 || !attemptStates.every(isFinishedState)) {
    return { action: 'wait' } as const
  }
  const done = attemptStates.flatMap((state, index) => (state === 'done' ? [index] : []))
  return done.length >= MIN_ATTEMPTS_PER_GROUP
    ? ({ action: 'start', attemptIndexes: done } as const)
    : ({ action: 'skip' } as const)
}
