import type { WorkingPath } from '@shared/types/brand'
import { useEffect, useReducer, useRef } from 'react'
import type { DiffScopeSelection } from '@/features/diff-panel/state/diff-scope-store'
import { api } from '@/shared/lib/ipc'
import { createRendererLogger } from '@/shared/lib/logger'
import { feedDiffMemoryFromTreeChanges } from './diff-memory-feed'
import {
  beginRead,
  type DiffRead,
  diffPanelReducer,
  diffScopeKey,
  failRead,
  initialDiffState,
  rememberDiffs,
  settleRead,
} from './diff-panel-diffs-state'

const logger = createRendererLogger('diff-panel-diffs')
const DIFF_TRANSPORT_FAILURE_MESSAGE = 'The diff could not be loaded from the main process.'

function isStaleDiffRequest(
  requestId: number,
  latestRequestId: number,
  currentWorkingPath: string | null,
  requestedWorkingPath: string,
) {
  return requestId !== latestRequestId || currentWorkingPath !== requestedWorkingPath
}

/**
 * Load the diff for a scope, or null when this loader does not own it.
 *
 * A turn's diff comes from the checkpoint store. The mount effect skips turn scopes, but the imperative
 * refresh did not: "Try again" on a failed turn diff shelled out to `git diff` and replaced the failure
 * with the working tree's file list under the turn's label.
 */
function fetchDiffsForScope(
  workingPath: WorkingPath,
  selection: DiffScopeSelection,
  preferredBaseRef: string | null,
) {
  if (selection.kind === 'turn') return null
  if (selection.kind === 'branch') {
    return api.getGitBranchDiff(workingPath, selection.baseRef ?? '')
  }
  if (selection.kind === 'all') {
    const targetBase = selection.baseRef ?? preferredBaseRef ?? ''
    const hasAllDiff = 'getGitAllChangesDiff' in api
    return hasAllDiff
      ? api.getGitAllChangesDiff(workingPath, targetBase)
      : api.getGitDiff(workingPath)
  }
  return api.getGitDiff(workingPath)
}

function resolveEffectiveSelection(selection: DiffScopeSelection, preferredBaseRef: string | null) {
  const effective: DiffScopeSelection =
    selection.kind === 'all' && selection.baseRef === null && preferredBaseRef !== null
      ? { kind: 'all', baseRef: preferredBaseRef }
      : selection
  return effective
}

/**
 * Load and refresh diffs for the active scope (working tree or branch-vs-base).
 *
 * The path is a **working path**, not a project path: for a worktree-mode session it is
 * the Session worktree. Naming it precisely matters here because reading the project
 * path instead is exactly the defect ADR 0018 fixed.
 */
export function useDiffPanelDiffs(
  workingPath: WorkingPath | null,
  selection: DiffScopeSelection,
  /**
   * Bumped to refetch. Refresh used to be implemented by remounting the whole panel, which threw
   * away everything panel-local: the scroll position in a long diff, the navigator's collapsed
   * folders, the line selection, and the commit message the user was in the middle of typing.
   */
  refreshToken = 0,
  /** Linked Change request target branch when known, prioritized in `all` scope. */
  preferredBaseRef: string | null = null,
) {
  const effectiveSelection = resolveEffectiveSelection(selection, preferredBaseRef)
  const key = diffScopeKey(workingPath, effectiveSelection)
  const [state, dispatch] = useReducer(diffPanelReducer, key, initialDiffState)
  const currentWorkingPath = useRef(workingPath)
  const diffRequestId = useRef(0)
  /** The scope the diff on screen was loaded for; null while none is. */
  const loadedScope = useRef<string | null>(null)
  const selectionRef = useRef(selection)
  const preferredBaseRefRef = useRef(preferredBaseRef)
  useEffect(() => {
    selectionRef.current = selection
    preferredBaseRefRef.current = preferredBaseRef
  }, [selection, preferredBaseRef])

  useEffect(() => {
    currentWorkingPath.current = workingPath
  }, [workingPath])

  const scopeKind = effectiveSelection.kind
  const branchBaseRef =
    effectiveSelection.kind === 'branch' || effectiveSelection.kind === 'all'
      ? (effectiveSelection.baseRef ?? '')
      : ''

  // Remember what a scope shows once it settled, with the file objects the reducer kept.
  useEffect(() => {
    if (state.key === null || state.isLoading || state.error !== null) return
    /*
     * Subscribed here, not in the workspace shell: nothing is remembered before the panel loads,
     * so the feed costs the launch graph nothing (from the shell the memory became one more
     * chat-ready chunk). It starts with the first remembered diff and outlives the panel, so a
     * change made while the panel is closed still forgets what it would show.
     */
    feedDiffMemoryFromTreeChanges((listener) => api.onGitWorkingTreeChanged(listener))
    rememberDiffs(state.key, {
      fileDiffs: state.fileDiffs,
      resolvedBaseRef: state.resolvedBaseRef,
      automaticFellBackToWorkingTree: state.automaticFellBackToWorkingTree,
      showsWorkingTree: state.showsWorkingTree,
      untrackedNotListed: state.untrackedNotListed,
      untrackedUnavailable: state.untrackedUnavailable,
    })
  }, [state])

  useEffect(() => {
    diffRequestId.current += 1
    const requestId = diffRequestId.current
    /*
     * Nothing to load for a turn: its diff comes from the checkpoint store. Running anyway meant
     * every refresh - each turn end, each working-tree broadcast, each window focus - shelled out to
     * `git diff` for a result the panel then discarded.
     */
    if (!workingPath || scopeKind === 'turn') {
      loadedScope.current = null
      dispatch({ type: 'show', key: null })
      return
    }
    const scopedSelection: DiffScopeSelection =
      scopeKind === 'branch'
        ? { kind: 'branch', baseRef: branchBaseRef }
        : scopeKind === 'all'
          ? { kind: 'all', baseRef: branchBaseRef || null }
          : { kind: 'unstaged' }
    // Never null here: the turn scope returned above.
    const pending = fetchDiffsForScope(workingPath, scopedSelection, preferredBaseRef)
    if (pending === null) return

    const read: DiffRead = {
      loadedScope,
      dispatch,
      scope: diffScopeKey(workingPath, scopedSelection),
    }
    beginRead(read)
    let cancelled = false
    pending
      .then((result) => {
        if (cancelled || requestId !== diffRequestId.current) return
        settleRead(read, result)
      })
      .catch((error: unknown) => {
        /*
         * Only an unexpected transport failure reaches here; expected git failures arrive as
         * { ok: false } above. It still needs a message: a null error rendered as "No changes to
         * review", which tells the user their work is committed when the panel could not read
         * the tree at all.
         */
        if (cancelled || requestId !== diffRequestId.current) return
        // refreshToken identifies which refresh generation failed (matches useSessionTurns).
        logger.warn('Failed to load diffs', { error: String(error), refreshToken })
        failRead(read, DIFF_TRANSPORT_FAILURE_MESSAGE)
      })
    return () => {
      cancelled = true
    }
  }, [workingPath, scopeKind, branchBaseRef, preferredBaseRef, refreshToken])

  async function refreshDiff(workingPathToRefresh: WorkingPath) {
    // Nothing to refresh for a turn: its diff is owned by the checkpoint store, not this loader.
    const currentEffective = resolveEffectiveSelection(
      selectionRef.current,
      preferredBaseRefRef.current,
    )
    const pending = fetchDiffsForScope(
      workingPathToRefresh,
      currentEffective,
      preferredBaseRefRef.current,
    )
    if (pending === null) return

    diffRequestId.current += 1
    const requestId = diffRequestId.current
    const read: DiffRead = {
      loadedScope,
      dispatch,
      scope: diffScopeKey(workingPathToRefresh, currentEffective),
    }
    beginRead(read)
    try {
      const result = await pending
      if (
        isStaleDiffRequest(
          requestId,
          diffRequestId.current,
          currentWorkingPath.current,
          workingPathToRefresh,
        )
      ) {
        return
      }
      settleRead(read, result)
    } catch {
      if (
        isStaleDiffRequest(
          requestId,
          diffRequestId.current,
          currentWorkingPath.current,
          workingPathToRefresh,
        )
      ) {
        return
      }
      failRead(read, DIFF_TRANSPORT_FAILURE_MESSAGE)
    }
  }

  // In the render that changes the working path or scope, show what that scope has, not the last.
  const shown = state.key === key ? state : initialDiffState(key)
  return {
    fileDiffs: shown.fileDiffs,
    isLoading: shown.isLoading,
    isRefreshing: shown.isRefreshing,
    error: shown.error,
    resolvedBaseRef: shown.resolvedBaseRef,
    automaticFellBackToWorkingTree: shown.automaticFellBackToWorkingTree,
    showsWorkingTree: shown.showsWorkingTree,
    untrackedNotListed: shown.untrackedNotListed,
    untrackedUnavailable: shown.untrackedUnavailable,
    refreshDiff,
  }
}
