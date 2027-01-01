import type { RepositoryPath, SessionId, WorkingPath } from '@shared/types/brand'
import type { SessionDetail } from '@shared/types/session'
import type { TurnCheckpointSummary } from '@shared/types/turn-diff'
import { useEffect, useRef, useState } from 'react'
import { useBackgroundRunStore } from '@/features/chat/state'
import { useUIStore } from '@/shell/ui-store'
import { AUTO_COLLAPSE_FILE_THRESHOLD } from '../lib/diff-filters'
import { selectThreadDiffScopeSelection, useDiffScopeStore } from '../state/diff-scope-store'
import { useBaseRefChoices } from './useBaseRefChoices'
import { useCommitPaths } from './useCommitPaths'
import { useDiffGitWorkflow } from './useDiffGitWorkflow'
import { useDiffPanelGitActions } from './useDiffPanelGitActions'
import {
  buildBaseRefControl,
  buildBodyExtras,
  commentsMatchLocalLines,
  buildDiffPanelLocalActions,
  resolveActiveGitStatus,
  resolveActiveHiveContext,
} from './useDiffPanelLocalActions'
import { reviewBodyDiff, useDisplayedDiff } from './useDisplayedDiff'
import { useHiveDiffRollup } from './useHiveDiffRollup'
import { useInlineChangeRequestThreads } from './useInlineChangeRequestThreads'
import { useReconcileTurnSelection } from './useReconcileTurnSelection'
import { useReviewKey } from './useReviewKey'
import { useSessionTurns } from './useSessionTurns'

function selectScope(input: {
  readonly scope: 'all' | 'branch' | 'unstaged' | 'turn'
  readonly scopeKey: string
  readonly turns: readonly TurnCheckpointSummary[]
  readonly selectTurn: (scopeKey: string, turnId: string) => void
  readonly selectGitScope: (scopeKey: string, scope: 'all' | 'branch' | 'unstaged') => void
}) {
  if (input.scope === 'turn') {
    const latestTurn = input.turns.at(-1)
    if (latestTurn) input.selectTurn(input.scopeKey, latestTurn.turnId)
    return
  }
  input.selectGitScope(input.scopeKey, input.scope)
}

function useDiffPanelToolbarState(defaultCollapsed: boolean) {
  const [hideWhitespace, setHideWhitespace] = useState(false)
  const [hideTests, setHideTests] = useState(false)
  const [singleFileMode, setSingleFileMode] = useState(false)
  const [collapseGeneration, setCollapseGeneration] = useState<{
    readonly collapsed: boolean
    readonly id: number
  } | null>(null)
  const allCollapsed = collapseGeneration ? collapseGeneration.collapsed : defaultCollapsed
  return {
    viewControls: { hideWhitespace, hideTests, singleFileMode, collapseGeneration },
    toolbarControls: {
      hideWhitespace,
      onToggleHideWhitespace: () => setHideWhitespace((value) => !value),
      hideTests,
      onToggleHideTests: () => setHideTests((value) => !value),
      singleFileMode,
      onToggleSingleFileMode: () => setSingleFileMode((value) => !value),
      allCollapsed,
      onToggleCollapseAll: () =>
        setCollapseGeneration((current) => ({
          collapsed: !(current ? current.collapsed : defaultCollapsed),
          id: (current?.id ?? 0) + 1,
        })),
    },
  }
}

function buildEffectiveBodyDiff(
  displayed: ReturnType<typeof useDisplayedDiff>,
  selection: ReturnType<typeof selectThreadDiffScopeSelection>,
  workingPath: WorkingPath | null,
  activeHiveGroup: ReturnType<typeof useHiveDiffRollup>['extraGroups'][number] | null,
) {
  const baseBodyDiff = reviewBodyDiff(displayed, selection, workingPath)
  if (!activeHiveGroup) return baseBodyDiff
  return {
    ...baseBodyDiff,
    files: activeHiveGroup.files,
    contentKey: `hive:${activeHiveGroup.source.id}`,
  }
}

function useDiffScopeBindings(sessionId: SessionId | null, workingPath: WorkingPath | null) {
  const scopeByThreadKey = useDiffScopeStore((s) => s.byThreadKey)
  const selectGitScope = useDiffScopeStore((s) => s.selectGitScope)
  const selectBranchBaseRef = useDiffScopeStore((s) => s.selectBranchBaseRef)
  const selectTurn = useDiffScopeStore((s) => s.selectTurn)
  const scopeKey = sessionId ?? workingPath ?? ''
  const selection = selectThreadDiffScopeSelection(scopeByThreadKey, scopeKey || null)
  return { scopeKey, selection, selectGitScope, selectBranchBaseRef, selectTurn }
}

function usePanelFileNavigation() {
  const [fileNavigation, setFileNavigation] = useState<{
    readonly path: string
    readonly requestId: number
  } | null>(null)
  const navigateToFile = (path: string) =>
    setFileNavigation((current) => ({ path, requestId: (current?.requestId ?? 0) + 1 }))
  return { fileNavigation, navigateToFile }
}

function useSessionScopedState<T>(sessionId: SessionId | null, initial: T) {
  const [entry, setEntry] = useState<{ readonly sessionId: SessionId | null; readonly value: T }>({
    sessionId,
    value: initial,
  })
  const value = entry.sessionId === sessionId ? entry.value : initial
  const setValue = (next: T) => setEntry({ sessionId, value: next })
  return [value, setValue] as const
}

function canMutateDisplayedHunks(
  selectionKind: 'all' | 'branch' | 'unstaged' | 'turn',
  hasActiveHiveGroup: boolean,
  showsWorkingTree: boolean,
) {
  if (selectionKind === 'unstaged') return true
  return selectionKind === 'all' && !hasActiveHiveGroup && showsWorkingTree
}

function canMutatePrimaryBulk(
  canMutateLocal: boolean,
  activeContext: ReturnType<typeof resolveActiveHiveContext>,
) {
  return (
    canMutateLocal && !activeContext.activeWorktreeRunning && activeContext.activeHiveGroup === null
  )
}

export function useDiffPanelController(input: {
  readonly session: SessionDetail | null
  readonly workingPath: WorkingPath | null
  readonly repositoryPath: RepositoryPath | null
  readonly sessionId: SessionId | null
  readonly refreshToken: number
  readonly onOpenChangeRequest?: (url: string) => void
}) {
  const { session, workingPath, repositoryPath, sessionId, refreshToken, onOpenChangeRequest } =
    input
  const { scopeKey, selection, selectGitScope, selectBranchBaseRef, selectTurn } =
    useDiffScopeBindings(sessionId, workingPath)
  const commitPaths = useCommitPaths(workingPath, refreshToken)
  const showToast = useUIStore((state) => state.showToast)
  const baseRefChoices = useBaseRefChoices(repositoryPath)
  const turns = useSessionTurns(sessionId, refreshToken)
  const { fileNavigation, navigateToFile } = usePanelFileNavigation()
  const [activeHiveGroupId, setActiveHiveGroupId] = useSessionScopedState<string | null>(
    sessionId,
    null,
  )
  const [preferredBaseRef, setPreferredBaseRef] = useSessionScopedState<string | null>(
    sessionId,
    null,
  )
  const [hiveRefreshNonce, setHiveRefreshNonce] = useState(0)
  const primaryRunActive = useBackgroundRunStore((state) =>
    sessionId !== null ? state.activeRunIds.has(sessionId) : false,
  )
  const refreshDiffRef = useRef<(path: WorkingPath) => Promise<void>>(() => Promise.resolve())

  const workflow = useDiffGitWorkflow({
    session,
    sessionId,
    workingPath,
    refreshToken,
    refreshDiff: (path) => refreshDiffRef.current(path),
    showToast,
  })
  const displayed = useDisplayedDiff({
    sessionId,
    workingPath,
    selection,
    refreshToken,
    preferredBaseRef: workflow.vcsStatus?.changeRequest?.baseRef || preferredBaseRef,
  })
  useEffect(() => {
    refreshDiffRef.current = displayed.refreshDiff
  }, [displayed.refreshDiff])
  const toolbar = useDiffPanelToolbarState(
    displayed.fileDiffs.length > AUTO_COLLAPSE_FILE_THRESHOLD,
  )
  const { reviewKey, keyForSession } = useReviewKey({ scopeKey, selection })
  const hiveRollup = useHiveDiffRollup({
    enabled: selection.kind === 'all',
    sessionId,
    sessionTitle: session?.title ?? 'Current session',
    workingPath,
    currentBranch: workflow.git.status?.branch ?? null,
    primaryFiles: displayed.fileDiffs,
    refreshToken: refreshToken + hiveRefreshNonce,
  })
  if (hiveRollup.preferredBaseRef !== preferredBaseRef) {
    setPreferredBaseRef(hiveRollup.preferredBaseRef)
  }
  useReconcileTurnSelection(scopeKey, turns)

  const canMutateLocal = selection.kind === 'unstaged' || selection.kind === 'all'
  const activeContext = resolveActiveHiveContext({
    isAllScope: selection.kind === 'all',
    activeHiveGroupId,
    hiveRollup,
    workingPath,
    primaryRunActive,
    vcsStatus: workflow.vcsStatus,
  })
  const allowPrimaryBulk = canMutatePrimaryBulk(canMutateLocal, activeContext)
  const gitActions = useDiffPanelGitActions({
    workingPath,
    fallbackHasChanges: allowPrimaryBulk && displayed.fileDiffs.length > 0,
    canMutateWorkingTree: allowPrimaryBulk,
    refreshDiff: displayed.refreshDiff,
    onExternalTreeMutated: () => setHiveRefreshNonce((count) => count + 1),
  })
  const inlineThreads = useInlineChangeRequestThreads({
    url: activeContext.activeChangeRequestUrl,
    refreshToken,
  })
  const { localFileActions, hunkActions } = buildDiffPanelLocalActions({
    canMutateLocal,
    canMutateHunks: canMutateDisplayedHunks(
      selection.kind,
      activeContext.activeHiveGroup !== null,
      displayed.showsWorkingTree,
    ),
    activeWorkingPath: activeContext.activeWorkingPath,
    activeHiveGroup: activeContext.activeHiveGroup,
    activeWorktreeRunning: activeContext.activeWorktreeRunning,
    gitStatus: resolveActiveGitStatus(activeContext, gitActions.gitStatus, hiveRollup),
    shownFiles: activeContext.activeHiveGroup?.files ?? displayed.fileDiffs,
    handlers: gitActions,
  })
  const bodyDiff = buildEffectiveBodyDiff(
    displayed,
    selection,
    workingPath,
    activeContext.activeHiveGroup,
  )
  const bodyExtras = buildBodyExtras({
    commentsMatchLines: commentsMatchLocalLines(
      selection.kind,
      resolveActiveGitStatus(activeContext, gitActions.gitStatus, hiveRollup),
    ),
    viewControls: toolbar.viewControls,
    localFileActions,
    hunkActions,
    isAllScope: selection.kind === 'all',
    activeContext,
    inlineThreads,
    hiveRollup,
    activeHiveGroupId,
    onSelectHiveGroup: setActiveHiveGroupId,
    ...(onOpenChangeRequest === undefined ? {} : { onOpenChangeRequest }),
  })

  return {
    selection,
    turns,
    commitPaths,
    showToast,
    workflow,
    displayed,
    gitActions,
    reviewKeys: { reviewKey, keyForSession },
    fileNavigation,
    navigateToFile,
    baseRefControl: buildBaseRefControl(selection, baseRefChoices, displayed, (baseRef) =>
      selectBranchBaseRef(scopeKey, baseRef),
    ),
    onSelectScope: (scope: 'all' | 'branch' | 'unstaged' | 'turn') => {
      setActiveHiveGroupId(null)
      selectScope({ scope, scopeKey, turns, selectTurn, selectGitScope })
    },
    onSelectTurn: (turnId: string) => {
      setActiveHiveGroupId(null)
      selectTurn(scopeKey, turnId)
    },
    toolbarControls: toolbar.toolbarControls,
    bodyDiff,
    bodyExtras,
  }
}
