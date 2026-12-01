import { matchBy } from '@diegogbrisa/ts-match'
import type { WorkingPath } from '@shared/types/brand'
import type { GitDiffSuccess, GitFileDiff } from '@shared/types/git'
import { useEffect, useReducer, useRef } from 'react'
import type { DiffScopeSelection } from '@/features/diff-panel/state/diff-scope-store'
import { api } from '@/shared/lib/ipc'
import { createRendererLogger } from '@/shared/lib/logger'

interface DiffPanelState {
  readonly fileDiffs: readonly GitFileDiff[]
  readonly isLoading: boolean
  /** Message from a typed load failure; null when the last load succeeded. */
  readonly error: string | null
  /** Which ref "Automatic" resolved to, so the control can name it instead of promising it. */
  readonly resolvedBaseRef: string | null
  /** True when Automatic resolved nothing and the working-tree diff was returned instead. */
  readonly automaticFellBackToWorkingTree: boolean
}

const logger = createRendererLogger('diff-panel-diffs')
const DIFF_TRANSPORT_FAILURE_MESSAGE = 'The diff could not be loaded from the main process.'

/** Carry main's report of what Automatic resolved to, so the UI can show it. */
function loadSuccessAction(result: GitDiffSuccess) {
  const action: DiffPanelAction = {
    type: 'load-success',
    fileDiffs: result.files,
    resolvedBaseRef: result.resolvedBaseRef ?? null,
    automaticFellBackToWorkingTree: result.automaticFellBackToWorkingTree === true,
  }
  return action
}

type DiffPanelAction =
  | { readonly type: 'clear' }
  | { readonly type: 'start-loading' }
  | {
      readonly type: 'load-success'
      readonly fileDiffs: readonly GitFileDiff[]
      readonly resolvedBaseRef: string | null
      readonly automaticFellBackToWorkingTree: boolean
    }
  | { readonly type: 'load-failure'; readonly error: string | null }

/**
 * The new file list, reusing each unchanged file object, and the old list itself when nothing
 * changed, so a refresh that found the same diff re-renders nothing and one that changed a file
 * re-prepares only that file.
 */
function reuseUnchangedFiles(previous: readonly GitFileDiff[], next: readonly GitFileDiff[]) {
  const previousByPath = new Map(previous.map((file) => [file.path, file] as const))
  let changed = previous.length !== next.length
  const merged = next.map((file, index) => {
    const old = previousByPath.get(file.path)
    const same =
      old !== undefined &&
      old.diff === file.diff &&
      old.additions === file.additions &&
      old.deletions === file.deletions
    if (!same || previous[index] !== old) changed = true
    return same ? old : file
  })
  return changed ? merged : previous
}

/** What a loaded diff was read for: a refresh of the same scope keeps it on screen. */
function diffScopeKey(workingPath: string, selection: DiffScopeSelection) {
  const baseRef = selection.kind === 'branch' ? (selection.baseRef ?? '') : ''
  return `${workingPath}\u0000${selection.kind}\u0000${baseRef}`
}

function diffPanelReducer(state: DiffPanelState, action: DiffPanelAction) {
  return matchBy(action, 'type')
    .with('clear', () => ({
      fileDiffs: [],
      isLoading: false,
      error: null,
      resolvedBaseRef: null,
      automaticFellBackToWorkingTree: false,
    }))
    .with('start-loading', () => ({
      ...state,
      /*
       * Loading starts only for another scope, so the files on screen belong to the previous one.
       * Kept, they were prepared and remembered as the new scope's diff, and reused by
       * `reuseUnchangedFiles` as if the new scope had loaded them.
       */
      fileDiffs: [],
      isLoading: true,
      // A retry is a fresh request. Keeping the previous failure visible masked its loading state.
      error: null,
      /*
       * Reset what the last load reported about Automatic. Keeping it meant the header claimed the
       * working tree was on display while a newly selected base ref was loading - two contradictory
       * statements about the same screen, which is the class of thing this reporting exists to remove.
       */
      resolvedBaseRef: null,
      automaticFellBackToWorkingTree: false,
    }))
    .with('load-success', (value) => ({
      ...state,
      fileDiffs: reuseUnchangedFiles(state.fileDiffs, value.fileDiffs),
      isLoading: false,
      error: null,
      resolvedBaseRef: value.resolvedBaseRef,
      automaticFellBackToWorkingTree: value.automaticFellBackToWorkingTree,
    }))
    .with('load-failure', (value) => ({
      ...state,
      fileDiffs: [],
      isLoading: false,
      error: value.error,
      // Reset, or the base-ref label keeps naming what a previous successful load resolved.
      resolvedBaseRef: null,
      automaticFellBackToWorkingTree: false,
    }))
    .exhaustive()
}

interface DiffRead {
  readonly loadedScope: MutableRef<string | null>
  readonly dispatch: (action: DiffPanelAction) => void
  readonly scope: string
}

interface MutableRef<T> {
  current: T
}

/**
 * Show loading only when the diff on screen is for another scope, or there is none. A refresh of
 * the same scope keeps the diff mounted, so the reader keeps their place in it.
 */
function beginRead(read: DiffRead) {
  if (read.loadedScope.current === read.scope) return
  read.loadedScope.current = null
  read.dispatch({ type: 'start-loading' })
}

function settleRead(read: DiffRead, result: Awaited<ReturnType<typeof api.getGitDiff>>) {
  read.loadedScope.current = result.ok ? read.scope : null
  read.dispatch(
    result.ok ? loadSuccessAction(result) : { type: 'load-failure', error: result.message },
  )
}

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
function fetchDiffsForScope(workingPath: WorkingPath, selection: DiffScopeSelection) {
  if (selection.kind === 'turn') return null
  if (selection.kind === 'branch') {
    return api.getGitBranchDiff(workingPath, selection.baseRef ?? '')
  }
  return api.getGitDiff(workingPath)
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
) {
  const [state, dispatch] = useReducer(diffPanelReducer, {
    fileDiffs: [],
    // A working-tree or branch request is known at mount time. Rendering "No changes" until the
    // effect starts the request creates a blank/empty flash on slow hidden renderers and can leave
    // users without feedback while the initial diff bundle and IPC work start.
    isLoading: workingPath !== null && selection.kind !== 'turn',
    error: null,
    resolvedBaseRef: null,
    automaticFellBackToWorkingTree: false,
  })
  const currentWorkingPath = useRef(workingPath)
  const diffRequestId = useRef(0)
  /** The scope the diff on screen was loaded for; null while none is. */
  const loadedScope = useRef<string | null>(null)
  const selectionRef = useRef(selection)
  useEffect(() => {
    selectionRef.current = selection
  }, [selection])

  useEffect(() => {
    currentWorkingPath.current = workingPath
  }, [workingPath])

  const scopeKind = selection.kind
  const branchBaseRef = selection.kind === 'branch' ? (selection.baseRef ?? '') : ''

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
      dispatch({ type: 'clear' })
      return
    }
    const scopedSelection: DiffScopeSelection =
      scopeKind === 'branch' ? { kind: 'branch', baseRef: branchBaseRef } : { kind: 'unstaged' }
    // Never null here: the turn scope returned above.
    const pending = fetchDiffsForScope(workingPath, scopedSelection)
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
        loadedScope.current = null
        dispatch({ type: 'load-failure', error: DIFF_TRANSPORT_FAILURE_MESSAGE })
      })
    return () => {
      cancelled = true
    }
  }, [workingPath, scopeKind, branchBaseRef, refreshToken])

  async function refreshDiff(workingPathToRefresh: WorkingPath) {
    // Nothing to refresh for a turn: its diff is owned by the checkpoint store, not this loader.
    const pending = fetchDiffsForScope(workingPathToRefresh, selectionRef.current)
    if (pending === null) return

    diffRequestId.current += 1
    const requestId = diffRequestId.current
    const read: DiffRead = {
      loadedScope,
      dispatch,
      scope: diffScopeKey(workingPathToRefresh, selectionRef.current),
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
      loadedScope.current = null
      dispatch({ type: 'load-failure', error: DIFF_TRANSPORT_FAILURE_MESSAGE })
    }
  }

  return { ...state, refreshDiff }
}
