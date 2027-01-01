import type { ScheduledTaskRun, ScheduledTaskRunReason } from '@shared/types/scheduled-task'

export const RUN_HISTORY_FILTERS = ['all', 'started', 'failed', 'skipped'] as const
export type RunHistoryFilter = (typeof RUN_HISTORY_FILTERS)[number]

/** Entries shown before "Show older", and added by each click on it. A streak is one entry. */
export const RUN_HISTORY_PAGE_SIZE = 8

const MIN_STREAK_RUNS = 2

/** A run, or consecutive Skipped runs that share one reason, folded into one band. */
export type RunHistoryEntry =
  | { readonly kind: 'run'; readonly key: string; readonly run: ScheduledTaskRun }
  | {
      readonly kind: 'streak'
      /** The oldest run's id, so a streak that grows with a newer run keeps its open state. */
      readonly key: string
      readonly reason: ScheduledTaskRunReason
      /** Newest first, as the history lists them. */
      readonly runs: readonly ScheduledTaskRun[]
    }

/** The reason a run may fold under; a broken Wake check is an anomaly and never folds. */
function foldableReason(run: ScheduledTaskRun) {
  if (run.status !== 'skipped' || run.reason === 'wake-check-failed') return null
  return run.reason ?? null
}

function closeStreak(pending: readonly ScheduledTaskRun[], reason: ScheduledTaskRunReason | null) {
  const oldest = pending.at(-1)
  if (!oldest) return []
  if (reason !== null && pending.length >= MIN_STREAK_RUNS) {
    return [{ kind: 'streak', key: oldest.id, reason, runs: pending } satisfies RunHistoryEntry]
  }
  return pending.map((run) => ({ kind: 'run', key: run.id, run }) satisfies RunHistoryEntry)
}

/**
 * Folds 2 or more consecutive Skipped runs with the same reason into one streak; every other run
 * stays its own entry, in order. Fold first and filter after, so a streak never spans a run the
 * filter hides.
 */
export function foldQuietStreaks(runs: readonly ScheduledTaskRun[]) {
  const entries: RunHistoryEntry[] = []
  let pending: ScheduledTaskRun[] = []
  let pendingReason: ScheduledTaskRunReason | null = null
  for (const run of runs) {
    const reason = foldableReason(run)
    if (pending.length > 0 && (reason === null || reason !== pendingReason)) {
      entries.push(...closeStreak(pending, pendingReason))
      pending = []
    }
    pending.push(run)
    pendingReason = reason
  }
  entries.push(...closeStreak(pending, pendingReason))
  return entries
}

export function countRunHistory(runs: readonly ScheduledTaskRun[]) {
  return {
    all: runs.length,
    started: runs.filter((run) => run.status === 'started').length,
    failed: runs.filter((run) => run.status === 'failed').length,
    skipped: runs.filter((run) => run.status === 'skipped').length,
  }
}

export type RunHistoryCounts = ReturnType<typeof countRunHistory>

function entryMatches(entry: RunHistoryEntry, filter: RunHistoryFilter) {
  if (filter === 'all') return true
  // A streak holds only Skipped runs.
  if (entry.kind === 'streak') return filter === 'skipped'
  return entry.run.status === filter
}

export function filterRunHistory(entries: readonly RunHistoryEntry[], filter: RunHistoryFilter) {
  return entries.filter((entry) => entryMatches(entry, filter))
}

function runsIn(entry: RunHistoryEntry) {
  return entry.kind === 'streak' ? entry.runs.length : 1
}

/** The first `pages` pages of entries, and how many runs lie beyond them. */
export function pageRunHistory(entries: readonly RunHistoryEntry[], pages: number) {
  const shown = pages * RUN_HISTORY_PAGE_SIZE
  return {
    visible: entries.slice(0, shown),
    hiddenRuns: entries.slice(shown).reduce((total, entry) => total + runsIn(entry), 0),
  }
}
