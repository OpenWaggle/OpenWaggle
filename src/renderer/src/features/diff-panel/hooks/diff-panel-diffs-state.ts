import { matchBy } from '@openwaggle/ts-match'
import type { GitDiffSuccess, GitFileDiff } from '@shared/types/git'
import { isSameWorkingTree } from '@shared/utils/worktree'
import type { DiffScopeSelection } from '@/features/diff-panel/state/diff-scope-store'
import type { api } from '@/shared/lib/ipc'

/**
 * The diff panel loader's state: what each scope shows, the per-scope memory that lets a revisit
 * paint at once, and the read steps that keep a same-scope refresh on screen.
 */
interface DiffPanelState {
  /** The scope the state below belongs to (`diffScopeKey`); null for a turn or no working path. */
  readonly key: string | null
  readonly fileDiffs: readonly GitFileDiff[]
  readonly isLoading: boolean
  /** True while any read (initial load or same-scope refresh) is in flight for `key`. */
  readonly isRefreshing: boolean
  /** Message from a typed load failure; null when the last load succeeded. */
  readonly error: string | null
  /** Which ref "Automatic" resolved to, so the control can name it instead of promising it. */
  readonly resolvedBaseRef: string | null
  /** True when Automatic resolved nothing and the working-tree diff was returned instead. */
  readonly automaticFellBackToWorkingTree: boolean
  /** True when the files shown are exactly the working tree's, whatever base was asked for. */
  readonly showsWorkingTree: boolean
  /** Untracked files the Session Host counted past its listing bound; 0 when it listed them all. */
  readonly untrackedNotListed: number
  /** The Session Host could not list the untracked files, so only tracked changes are shown. */
  readonly untrackedUnavailable: boolean
}

/** What a scope shows before anything loaded for it. */
const NOTHING_LOADED: DiffLoadResult = {
  fileDiffs: [],
  resolvedBaseRef: null,
  automaticFellBackToWorkingTree: false,
  showsWorkingTree: false,
  untrackedNotListed: 0,
  untrackedUnavailable: false,
}

/** A working path cannot hold NUL, so a key's path prefix names exactly one working path. */
const SCOPE_KEY_SEPARATOR = '\u0000'

type DiffLoadResult = Pick<
  DiffPanelState,
  | 'fileDiffs'
  | 'resolvedBaseRef'
  | 'automaticFellBackToWorkingTree'
  | 'showsWorkingTree'
  | 'untrackedNotListed'
  | 'untrackedUnavailable'
>

interface RememberedDiff {
  readonly result: DiffLoadResult
  /** The UTF-16 code units of its patch text, what the memory bound counts. */
  readonly units: number
}

/**
 * The last diff each scope showed, so a panel that mounts again (a Session revisit, or a switch
 * back from another panel) or a switch back to a scope paints it at once and refreshes behind it.
 * Oldest first, bounded by count and by patch text: a few huge diffs must not pin hundreds of MiB.
 */
const lastLoadedDiffs = new Map<string, RememberedDiff>()
const MAX_REMEMBERED_DIFFS = 16
// Patch strings are UTF-16, so code units are the measure the parser budgets use too; counting
// encoded bytes would allocate another copy of every patch. 16 Mi units is up to about 32 MiB of
// heap (half that for Latin-1 text, which V8 stores one byte per unit).
const MAX_REMEMBERED_DIFF_UNITS = 16 * 1024 * 1024
let rememberedUnits = 0

function forgetDiff(key: string) {
  const remembered = lastLoadedDiffs.get(key)
  if (remembered === undefined) return
  rememberedUnits -= remembered.units
  lastLoadedDiffs.delete(key)
}

function patchUnitsOf(result: DiffLoadResult) {
  return result.fileDiffs.reduce((total, file) => total + file.diff.length, 0)
}

/**
 * Remember what `key` showed, dropping the oldest diffs past the bound. A diff larger than the
 * whole bound is not remembered: its revisit shows its loading state, never an older diff.
 */
export function rememberDiffs(key: string, result: DiffLoadResult) {
  forgetDiff(key)
  const units = patchUnitsOf(result)
  if (units > MAX_REMEMBERED_DIFF_UNITS) return
  lastLoadedDiffs.set(key, { result, units })
  rememberedUnits += units
  for (const oldest of lastLoadedDiffs.keys()) {
    const withinBound =
      lastLoadedDiffs.size <= MAX_REMEMBERED_DIFFS && rememberedUnits <= MAX_REMEMBERED_DIFF_UNITS
    if (withinBound) break
    forgetDiff(oldest)
  }
}

/**
 * Forget every scope's diff of a working tree the app changed (#547). Main broadcasts
 * `git:working-tree-changed` after each mutation it runs for any window: a commit, revert or
 * stage, a checkout, a saved file, a worktree operation. Those diffs no longer match the tree, and
 * the next open would paint files that stopped differing, even if the panel was closed when it
 * happened. A diff on screen stays until the refresh the same broadcast starts answers.
 * `diff-memory-feed.ts` feeds it the broadcasts.
 */
export function forgetDiffsOfTree(changedPath: string) {
  for (const key of [...lastLoadedDiffs.keys()]) {
    const workingPath = key.slice(0, key.indexOf(SCOPE_KEY_SEPARATOR))
    if (isSameWorkingTree(workingPath, changedPath)) forgetDiff(key)
  }
}

/** Forgets every remembered diff; tests that reuse one working path start from nothing. */
export function forgetLoadedDiffs() {
  lastLoadedDiffs.clear()
  rememberedUnits = 0
}

/**
 * What the panel shows for `key` before its read answers: the remembered diff, or the loading
 * state. A known working-tree or branch request reports loading from the first render: rendering
 * "No changes" until the effect started the request flashed an empty panel.
 */
export function initialDiffState(key: string | null) {
  const remembered = key === null ? undefined : lastLoadedDiffs.get(key)?.result
  const state: DiffPanelState = {
    ...(remembered ?? NOTHING_LOADED),
    key,
    isLoading: key !== null && remembered === undefined,
    isRefreshing: key !== null,
    error: null,
  }
  return state
}

/** Carry main's report of what Automatic resolved to, so the UI can show it. */
function loadSuccessAction(result: GitDiffSuccess) {
  const action: DiffPanelAction = {
    type: 'load-success',
    fileDiffs: result.files,
    resolvedBaseRef: result.resolvedBaseRef ?? null,
    automaticFellBackToWorkingTree: result.automaticFellBackToWorkingTree === true,
    showsWorkingTree: result.showsWorkingTree === true,
    untrackedNotListed: result.untrackedNotListed ?? 0,
    untrackedUnavailable: result.untrackedUnavailable === true,
  }
  return action
}

type DiffPanelAction =
  | { readonly type: 'show'; readonly key: string | null }
  | { readonly type: 'refresh-start' }
  | {
      readonly type: 'load-success'
      readonly fileDiffs: readonly GitFileDiff[]
      readonly resolvedBaseRef: string | null
      readonly automaticFellBackToWorkingTree: boolean
      readonly showsWorkingTree: boolean
      readonly untrackedNotListed: number
      readonly untrackedUnavailable: boolean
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
      old.deletions === file.deletions &&
      old.omitted === file.omitted
    if (!same || previous[index] !== old) changed = true
    return same ? old : file
  })
  return changed ? merged : previous
}

/**
 * What a loaded diff was read for: a refresh of the same scope keeps it on screen. Null for a turn,
 * whose diff the checkpoint store owns, and for no working path.
 */
export function diffScopeKey(workingPath: string | null, selection: DiffScopeSelection) {
  if (workingPath === null || selection.kind === 'turn') return null
  const baseRef =
    selection.kind === 'branch' || selection.kind === 'all' ? (selection.baseRef ?? '') : ''
  return [workingPath, selection.kind, baseRef].join(SCOPE_KEY_SEPARATOR)
}

export function diffPanelReducer(state: DiffPanelState, action: DiffPanelAction) {
  return (
    matchBy(action, 'type')
      /*
       * Another scope: its remembered diff, or its loading state. Never the previous scope's files,
       * which were prepared and remembered as the new scope's diff and reused by
       * `reuseUnchangedFiles` as if the new scope had loaded them. Resetting what the last load
       * reported about Automatic matters too: keeping it claimed the working tree was on display
       * while a newly selected base ref was loading.
       */
      .with('show', (value) => initialDiffState(value.key))
      .with('refresh-start', () => ({ ...state, isRefreshing: true }))
      .with('load-success', (value) => ({
        ...state,
        fileDiffs: reuseUnchangedFiles(state.fileDiffs, value.fileDiffs),
        isLoading: false,
        isRefreshing: false,
        error: null,
        resolvedBaseRef: value.resolvedBaseRef,
        automaticFellBackToWorkingTree: value.automaticFellBackToWorkingTree,
        showsWorkingTree: value.showsWorkingTree,
        untrackedNotListed: value.untrackedNotListed,
        untrackedUnavailable: value.untrackedUnavailable,
      }))
      .with('load-failure', (value) => ({
        ...state,
        fileDiffs: [],
        isLoading: false,
        isRefreshing: false,
        error: value.error,
        // Reset, or the base-ref label keeps naming what a previous successful load resolved.
        resolvedBaseRef: null,
        automaticFellBackToWorkingTree: false,
        showsWorkingTree: false,
        untrackedNotListed: 0,
        untrackedUnavailable: false,
      }))
      .exhaustive()
  )
}

export interface DiffRead {
  readonly loadedScope: MutableRef<string | null>
  readonly dispatch: (action: DiffPanelAction) => void
  readonly scope: string | null
}

interface MutableRef<T> {
  current: T
}

/**
 * Show loading only when the diff on screen is for another scope, or there is none. A refresh of
 * the same scope keeps the diff mounted, so the reader keeps their place in it.
 */
export function beginRead(read: DiffRead) {
  if (read.scope !== null && read.loadedScope.current === read.scope) {
    read.dispatch({ type: 'refresh-start' })
    return
  }
  const remembered = read.scope !== null && lastLoadedDiffs.has(read.scope)
  read.loadedScope.current = remembered ? read.scope : null
  read.dispatch({ type: 'show', key: read.scope })
}

export function settleRead(read: DiffRead, result: Awaited<ReturnType<typeof api.getGitDiff>>) {
  if (result.ok) {
    read.loadedScope.current = read.scope
    read.dispatch(loadSuccessAction(result))
    return
  }
  failRead(read, result.message)
}

/** A failed read forgets the scope's diff: a retry shows loading, not a diff it could not read. */
export function failRead(read: DiffRead, error: string | null) {
  read.loadedScope.current = null
  if (read.scope !== null) forgetDiff(read.scope)
  read.dispatch({ type: 'load-failure', error })
}
