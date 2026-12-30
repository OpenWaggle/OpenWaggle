import type { WorkingPath } from '@shared/types/brand'
import type { GitFileDiff, GitStatusSummary } from '@shared/types/git'
import type { DiffCardLocalFileHandlers } from '../components/DiffCardHeaderControls'
import { extractSingleHunkPatch } from '../lib/diff-filters'
import type { LocalHunkActionHandlers } from '../lib/hunk-actions-post-render'
import type { DiffScopeSelection } from '../state/diff-scope-store'
import type { useBaseRefChoices } from './useBaseRefChoices'
import type { useDisplayedDiff } from './useDisplayedDiff'
import type { HiveSourceDiffGroup } from './useHiveDiffRollup'

export function buildBaseRefControl(
  selection: DiffScopeSelection,
  baseRefChoices: ReturnType<typeof useBaseRefChoices>,
  displayed: ReturnType<typeof useDisplayedDiff>,
  onChange: (baseRef: string) => void,
) {
  return {
    current: selection.kind === 'branch' ? selection.baseRef : null,
    choices: baseRefChoices.choices,
    choicesLoaded: baseRefChoices.loaded,
    resolvedAutomatic: displayed.resolvedAutomaticBaseRef,
    fellBackToWorkingTree: displayed.automaticFellBackToWorkingTree,
    onChange,
  }
}

const WORKER_RUNNING_TOOLTIP = 'Worker is running'

interface LocalActionsInput {
  readonly canMutateLocal: boolean
  readonly activeWorkingPath: WorkingPath | null
  readonly activeHiveGroup: HiveSourceDiffGroup | null
  readonly activeWorktreeRunning: boolean
  readonly gitStatus: GitStatusSummary | null
  readonly shownFiles: readonly GitFileDiff[]
  readonly handlers: {
    readonly handleStageFile: (filePath: string, targetPath?: WorkingPath) => void
    readonly handleUnstageFile: (filePath: string, targetPath?: WorkingPath) => void
    readonly handleRevertFile: (filePath: string, targetPath?: WorkingPath) => void
    readonly handleStageHunk: (filePath: string, patch: string, targetPath?: WorkingPath) => void
    readonly handleUnstageHunk: (filePath: string, patch: string, targetPath?: WorkingPath) => void
    readonly handleRevertHunk: (filePath: string, patch: string, targetPath?: WorkingPath) => void
  }
}

/**
 * Builds per-file and per-section Stage / Unstage / Revert handlers for the currently displayed
 * local worktree, enforcing the idle-worktree guard when a Worker Run is active on that path.
 */
export function buildDiffPanelLocalActions(input: LocalActionsInput) {
  const {
    canMutateLocal,
    activeWorkingPath,
    activeHiveGroup,
    activeWorktreeRunning,
    gitStatus,
    shownFiles,
    handlers,
  } = input
  const enabled =
    canMutateLocal &&
    activeWorkingPath !== null &&
    (activeHiveGroup === null || activeHiveGroup.source.kind === 'local')

  if (!enabled) {
    const empty: {
      readonly localFileActions: DiffCardLocalFileHandlers | null
      readonly hunkActions: LocalHunkActionHandlers | null
    } = { localFileActions: null, hunkActions: null }
    return empty
  }

  const changedByPath = new Map(
    (gitStatus?.changedFiles ?? []).map((file) => [
      file.path,
      { staged: file.staged, unstaged: file.unstaged },
    ]),
  )
  const patchByPath = new Map(shownFiles.map((file) => [file.path, file.diff] as const))
  const disabledReason = activeWorktreeRunning ? WORKER_RUNNING_TOOLTIP : undefined
  const isPrimary = activeHiveGroup === null

  const localFileActions: DiffCardLocalFileHandlers = {
    actionStateOf: (filePath) => {
      const entry = isPrimary ? changedByPath.get(filePath) : undefined
      if (isPrimary && entry === undefined) return null
      return {
        canStage: entry ? entry.unstaged : true,
        canUnstage: entry ? entry.staged : false,
        canRevert: true,
        ...(disabledReason === undefined ? {} : { disabledReason }),
      }
    },
    onStageFile: (filePath) => handlers.handleStageFile(filePath, activeWorkingPath),
    onUnstageFile: (filePath) => handlers.handleUnstageFile(filePath, activeWorkingPath),
    onRevertFile: (filePath) => handlers.handleRevertFile(filePath, activeWorkingPath),
  }

  const hunkActions: LocalHunkActionHandlers = {
    canStageFile: (filePath) =>
      isPrimary ? (changedByPath.get(filePath)?.unstaged ?? false) : true,
    canUnstageFile: (filePath) =>
      isPrimary ? (changedByPath.get(filePath)?.staged ?? false) : false,
    canRevertFile: (filePath) => (isPrimary ? changedByPath.has(filePath) : true),
    ...(disabledReason === undefined ? {} : { disabledReason }),
    onStageHunk: (filePath, hunkIndex) => {
      const patch = extractSingleHunkPatch(patchByPath.get(filePath) ?? '', hunkIndex)
      if (patch) handlers.handleStageHunk(filePath, patch, activeWorkingPath)
    },
    onUnstageHunk: (filePath, hunkIndex) => {
      const patch = extractSingleHunkPatch(patchByPath.get(filePath) ?? '', hunkIndex)
      if (patch) handlers.handleUnstageHunk(filePath, patch, activeWorkingPath)
    },
    onRevertHunk: (filePath, hunkIndex) => {
      const patch = extractSingleHunkPatch(patchByPath.get(filePath) ?? '', hunkIndex)
      if (patch) handlers.handleRevertHunk(filePath, patch, activeWorkingPath)
    },
  }

  return { localFileActions, hunkActions }
}
