import { matchBy } from '@diegogbrisa/ts-match'
import type { GitDiffSuccess, GitFileDiff } from '@shared/types/git'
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
  /** Message from a typed load failure; null when the last load succeeded. */
  readonly error: string | null
  /** Which ref "Automatic" resolved to, so the control can name it instead of promising it. */
  readonly resolvedBaseRef: string | null
  /** True when Automatic resolved nothing and the working-tree diff was returned instead. */
  readonly automaticFellBackToWorkingTree: boolean
}

type DiffLoadResult = Pick<
  DiffPanelState,
  'fileDiffs' | 'resolvedBaseRef' | 'automaticFellBackToWorkingTree'
>

/**
 * The last diff each scope showed, so a panel that mounts again (a Session revisit, or a switch
 * back from another panel) or a switch back to a scope paints it at once and refreshes behind it.
 */
const lastLoadedDiffs = new Map<string, DiffLoadResult>()
const MAX_REMEMBERED_DIFFS = 16

export function rememberDiffs(key: string, result: DiffLoadResult) {
  lastLoadedDiffs.delete(key)
  lastLoadedDiffs.set(key, result)
  const oldest = lastLoadedDiffs.keys().next()
  if (lastLoadedDiffs.size > MAX_REMEMBERED_DIFFS && oldest.done !== true) {
    lastLoadedDiffs.delete(oldest.value)
  }
}

/** Forgets every remembered diff; tests that reuse one working path start from nothing. */
export function forgetLoadedDiffs() {
  lastLoadedDiffs.clear()
}

/**
 * What the panel shows for `key` before its read answers: the remembered diff, or the loading
 * state. A known working-tree or branch request reports loading from the first render: rendering
 * "No changes" until the effect started the request flashed an empty panel.
 */
export function initialDiffState(key: string | null) {
  const remembered = key === null ? undefined : lastLoadedDiffs.get(key)
  const state: DiffPanelState = {
    key,
    fileDiffs: remembered?.fileDiffs ?? [],
    isLoading: key !== null && remembered === undefined,
    error: null,
    resolvedBaseRef: remembered?.resolvedBaseRef ?? null,
    automaticFellBackToWorkingTree: remembered?.automaticFellBackToWorkingTree ?? false,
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
  }
  return action
}

type DiffPanelAction =
  | { readonly type: 'show'; readonly key: string | null }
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

/**
 * What a loaded diff was read for: a refresh of the same scope keeps it on screen. Null for a turn,
 * whose diff the checkpoint store owns, and for no working path.
 */
export function diffScopeKey(workingPath: string | null, selection: DiffScopeSelection) {
  if (workingPath === null || selection.kind === 'turn') return null
  const baseRef = selection.kind === 'branch' ? (selection.baseRef ?? '') : ''
  return `${workingPath}\u0000${selection.kind}\u0000${baseRef}`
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
  if (read.scope !== null && read.loadedScope.current === read.scope) return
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
  if (read.scope !== null) lastLoadedDiffs.delete(read.scope)
  read.dispatch({ type: 'load-failure', error })
}
