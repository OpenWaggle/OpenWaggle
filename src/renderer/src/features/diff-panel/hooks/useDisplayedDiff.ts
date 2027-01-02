import type { SessionId, WorkingPath } from '@shared/types/brand'
import type { DiffScopeSelection } from '@/features/diff-panel/state/diff-scope-store'
import { diffSelectionName } from '@/features/diff-panel/state/review-store'
import { useDiffPanelDiffs } from './useDiffPanelDiffs'
import { useTurnDiffFiles } from './useTurnDiffFiles'

/**
 * The diff currently on screen, whichever scope is active.
 *
 * Both loaders always run - their inputs decide which one has anything to say - and this picks the
 * one the active scope refers to. Kept together because the choice has to be made consistently for
 * the files, the loading state and the failure: presenting a turn whose checkpoint could not be read
 * as an empty diff told the user a past turn changed nothing.
 */
/** Reload the branch or working-tree diff, when there is a tree to reload. */
function refreshCurrentTree(
  workingPath: WorkingPath | null,
  refreshDiff: (workingPath: WorkingPath) => Promise<void>,
) {
  if (workingPath) void refreshDiff(workingPath)
}

export function useDisplayedDiff(input: {
  readonly sessionId: SessionId | null
  readonly workingPath: WorkingPath | null
  readonly selection: DiffScopeSelection
  readonly refreshToken: number
  readonly preferredBaseRef?: string | null
}) {
  const branchOrTreeDiffs = useDiffPanelDiffs(
    input.workingPath,
    input.selection,
    input.refreshToken,
    input.preferredBaseRef ?? null,
  )
  const turnFiles = useTurnDiffFiles(input.sessionId, input.selection)
  const isTurnScope = input.selection.kind === 'turn'

  return {
    fileDiffs: isTurnScope ? turnFiles.files : branchOrTreeDiffs.fileDiffs,
    isLoading: isTurnScope ? turnFiles.isLoading : branchOrTreeDiffs.isLoading,
    isRefreshing: isTurnScope ? turnFiles.isLoading : branchOrTreeDiffs.isRefreshing,
    loadError: isTurnScope ? turnFiles.error : branchOrTreeDiffs.error,
    refreshDiff: branchOrTreeDiffs.refreshDiff,
    /**
     * Retry whichever loader owns the active scope.
     *
     * "Try again" on a failed turn diff went to the diff loader, which does not own turn scopes: it first
     * ran a working-tree `git diff` and replaced the failure with the wrong files, then - once that was
     * stopped - did nothing at all.
     */
    retryLoad: isTurnScope
      ? turnFiles.retry
      : () => refreshCurrentTree(input.workingPath, branchOrTreeDiffs.refreshDiff),
    /** What "Automatic" resolved to, for the base-ref control to report. */
    resolvedAutomaticBaseRef: branchOrTreeDiffs.resolvedBaseRef,
    /** True when Automatic resolved nothing (or All matched default branch) and shows working tree. */
    automaticFellBackToWorkingTree:
      (input.selection.kind === 'branch' || input.selection.kind === 'all') &&
      branchOrTreeDiffs.automaticFellBackToWorkingTree,
    /** True when an `All` diff is exactly the working tree's, for an explicit base too. */
    showsWorkingTree: input.selection.kind === 'all' && branchOrTreeDiffs.showsWorkingTree,
    /** Untracked files the working-tree diff counted but did not list; a turn lists none. */
    untrackedNotListed: isTurnScope ? 0 : branchOrTreeDiffs.untrackedNotListed,
    untrackedUnavailable: !isTurnScope && branchOrTreeDiffs.untrackedUnavailable,
  }
}

/**
 * The diff for the review body, keyed by scope and tree: only a refresh of it keeps it shown. Not
 * by review thread: a draft that becomes a Session over the same tree shows the same diff, and a
 * key that changed under it kept its next large refresh from staying on screen (#540).
 */
export function reviewBodyDiff(
  displayed: ReturnType<typeof useDisplayedDiff>,
  selection: DiffScopeSelection,
  workingPath: WorkingPath | null,
) {
  return {
    files: displayed.fileDiffs,
    isLoading: displayed.isLoading,
    loadError: displayed.loadError,
    onRetryLoad: displayed.retryLoad,
    untrackedNotListed: displayed.untrackedNotListed,
    untrackedUnavailable: displayed.untrackedUnavailable,
    contentKey: `${diffSelectionName(selection)}\u0000${workingPath ?? ''}`,
  }
}
