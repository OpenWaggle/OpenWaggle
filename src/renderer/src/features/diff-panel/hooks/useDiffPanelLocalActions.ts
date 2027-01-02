import type { WorkingPath } from '@shared/types/brand'
import type { GitFileDiff, GitStatusSummary } from '@shared/types/git'
import type { DiffCardLocalFileHandlers } from '../components/DiffCardHeaderControls'
import type { DiffReviewBodyExtras } from '../components/DiffReviewBody'
import { extractSingleHunkPatch } from '../lib/diff-filters'
import { changeRequestShortNoun } from '../lib/inline-thread-helpers'
import type { LocalHunkActionHandlers } from '../lib/hunk-actions'
import type { DiffScopeSelection } from '../state/diff-scope-store'
import type { useBaseRefChoices } from './useBaseRefChoices'
import type { useDiffGitWorkflow } from './useDiffGitWorkflow'
import type { useDisplayedDiff } from './useDisplayedDiff'
import type { HiveSourceDiffGroup, useHiveDiffRollup } from './useHiveDiffRollup'
import type { useInlineChangeRequestThreads } from './useInlineChangeRequestThreads'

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

function resolveActiveChangeRequest(
  activeHiveGroup: HiveSourceDiffGroup | null,
  hiveRollup: ReturnType<typeof useHiveDiffRollup>,
  vcsStatus: ReturnType<typeof useDiffGitWorkflow>['vcsStatus'],
) {
  const link = activeHiveGroup?.source.changeRequest ?? hiveRollup.primaryChangeRequest ?? null
  const url = link?.identity.url ?? vcsStatus?.changeRequest?.url ?? null
  const provider = link?.identity.provider ?? vcsStatus?.sourceControlHost?.provider ?? null
  return { url, noun: changeRequestShortNoun(provider) }
}

function resolveActiveWorktree(
  activeHiveGroup: HiveSourceDiffGroup | null,
  hiveRollup: ReturnType<typeof useHiveDiffRollup>,
  workingPath: WorkingPath | null,
  primaryRunActive: boolean,
) {
  if (activeHiveGroup?.source.kind === 'local') {
    return {
      workingPath: activeHiveGroup.source.workingPath,
      running: activeHiveGroup.source.hasRunningWorker,
    }
  }
  const primaryRunning = hiveRollup.sources.some(
    (source) => source.kind === 'local' && source.isPrimary && source.hasRunningWorker,
  )
  return { workingPath, running: primaryRunActive || primaryRunning }
}

export function resolveActiveHiveContext(input: {
  readonly isAllScope: boolean
  readonly activeHiveGroupId: string | null
  readonly hiveRollup: ReturnType<typeof useHiveDiffRollup>
  readonly workingPath: WorkingPath | null
  readonly primaryRunActive: boolean
  readonly vcsStatus: ReturnType<typeof useDiffGitWorkflow>['vcsStatus']
}) {
  const { isAllScope, activeHiveGroupId, hiveRollup, workingPath, primaryRunActive, vcsStatus } =
    input
  const activeHiveGroup =
    isAllScope && activeHiveGroupId !== null
      ? (hiveRollup.extraGroups.find((group) => group.source.id === activeHiveGroupId) ?? null)
      : null
  const changeRequest = resolveActiveChangeRequest(activeHiveGroup, hiveRollup, vcsStatus)
  const worktree = resolveActiveWorktree(activeHiveGroup, hiveRollup, workingPath, primaryRunActive)
  return {
    activeHiveGroup,
    activeChangeRequestUrl: changeRequest.url,
    changeRequestNoun: changeRequest.noun,
    activeWorkingPath: worktree.workingPath,
    activeWorktreeRunning: worktree.running,
  }
}

export function resolveActiveGitStatus(
  activeContext: ReturnType<typeof resolveActiveHiveContext>,
  primaryGitStatus: GitStatusSummary | null,
  hiveRollup: ReturnType<typeof useHiveDiffRollup>,
) {
  if (activeContext.activeHiveGroup === null) return primaryGitStatus
  if (activeContext.activeWorkingPath === null) return null
  return hiveRollup.workerStatusByPath.get(activeContext.activeWorkingPath) ?? null
}

/**
 * True when the lines on screen are the PR/MR head's lines: the branch is level with its upstream
 * and, for any scope that includes the working tree, nothing is uncommitted. Otherwise a thread
 * or draft would land on the wrong line, so the panel holds them back.
 */
export function commentsMatchLocalLines(
  selectionKind: DiffScopeSelection['kind'],
  gitStatus: GitStatusSummary | null,
) {
  if (gitStatus === null || gitStatus.hasUpstream !== true) return false
  if (gitStatus.ahead > 0 || gitStatus.behind > 0) return false
  return selectionKind === 'branch' || (gitStatus.clean && selectionKind !== 'turn')
}

function remoteThreadsFor(
  inlineThreads: ReturnType<typeof useInlineChangeRequestThreads>,
  matchesLocalLines: boolean,
) {
  return matchesLocalLines
    ? inlineThreads
    : { ...inlineThreads, threads: [], draftComments: [], canAddDraft: false }
}

export function buildBodyExtras(input: {
  readonly commentsMatchLines: boolean
  readonly viewControls: NonNullable<DiffReviewBodyExtras['viewControls']>
  readonly localFileActions: NonNullable<DiffReviewBodyExtras['localFileActions']> | null
  readonly hunkActions: NonNullable<DiffReviewBodyExtras['hunkActions']> | null
  readonly isAllScope: boolean
  readonly activeContext: ReturnType<typeof resolveActiveHiveContext>
  readonly inlineThreads: ReturnType<typeof useInlineChangeRequestThreads>
  readonly hiveRollup: ReturnType<typeof useHiveDiffRollup>
  readonly activeHiveGroupId: string | null
  readonly onSelectHiveGroup: (id: string | null) => void
  readonly onOpenChangeRequest?: (url: string) => void
}) {
  const extras: DiffReviewBodyExtras = {
    viewControls: input.viewControls,
    localFileActions: input.localFileActions,
    hunkActions: input.hunkActions,
    remoteThreads: input.activeContext.activeChangeRequestUrl
      ? remoteThreadsFor(input.inlineThreads, input.commentsMatchLines)
      : null,
    commentsHeldBack:
      input.activeContext.activeChangeRequestUrl !== null &&
      !input.commentsMatchLines &&
      input.inlineThreads.threads.length > 0,
    changeRequestNoun: input.activeContext.changeRequestNoun,
    changeRequestUrl: input.activeContext.activeChangeRequestUrl,
    ...(input.onOpenChangeRequest === undefined
      ? {}
      : { onOpenChangeRequest: input.onOpenChangeRequest }),
    hiveGroups: input.isAllScope ? input.hiveRollup.extraGroups : [],
    activeHiveGroupId: input.activeHiveGroupId,
    onSelectHiveGroup: input.onSelectHiveGroup,
  }
  return extras
}

const WORKER_RUNNING_TOOLTIP = 'Worker is running'

interface LocalActionsInput {
  readonly canMutateLocal: boolean
  /**
   * True only when the rendered patch is relative to `HEAD` (Working tree scope, or All scope
   * after falling back to working tree). Combined `mergeBase..worktree` diffs include committed
   * branch hunks that must never receive working-tree Stage / Revert buttons.
   */
  readonly canMutateHunks: boolean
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
    canMutateHunks,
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
    gitStatus !== null &&
    (activeHiveGroup === null || activeHiveGroup.source.kind === 'local')

  if (!enabled) {
    const empty: {
      readonly localFileActions: DiffCardLocalFileHandlers | null
      readonly hunkActions: LocalHunkActionHandlers | null
    } = { localFileActions: null, hunkActions: null }
    return empty
  }

  const changedByPath = new Map(
    gitStatus.changedFiles.map((file) => [
      file.path,
      { staged: file.staged, unstaged: file.unstaged },
    ]),
  )
  const patchByPath = new Map(shownFiles.map((file) => [file.path, file.diff] as const))
  const disabledReason = activeWorktreeRunning ? WORKER_RUNNING_TOOLTIP : undefined

  const localFileActions: DiffCardLocalFileHandlers = {
    actionStateOf: (filePath) => {
      const entry = changedByPath.get(filePath)
      if (entry === undefined) return null
      return {
        canStage: entry.unstaged,
        canUnstage: entry.staged,
        canRevert: true,
        ...(disabledReason === undefined ? {} : { disabledReason }),
      }
    },
    onStageFile: (filePath) => handlers.handleStageFile(filePath, activeWorkingPath),
    onUnstageFile: (filePath) => handlers.handleUnstageFile(filePath, activeWorkingPath),
    onRevertFile: (filePath) => handlers.handleRevertFile(filePath, activeWorkingPath),
  }

  const hunkActions: LocalHunkActionHandlers | null = canMutateHunks
    ? {
        canStageFile: (filePath) => changedByPath.get(filePath)?.unstaged ?? false,
        canUnstageFile: (filePath) => changedByPath.get(filePath)?.staged ?? false,
        canRevertFile: (filePath) => changedByPath.has(filePath),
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
    : null

  return { localFileActions, hunkActions }
}
