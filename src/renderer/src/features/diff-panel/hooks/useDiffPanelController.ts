import type { RepositoryPath, SessionId, WorkingPath } from '@shared/types/brand'
import type { SessionDetail } from '@shared/types/session'
import type { TurnCheckpointSummary } from '@shared/types/turn-diff'
import { useState } from 'react'
import { useUIStore } from '@/shell/ui-store'
import type { DiffReviewBodyExtras } from '../components/DiffReviewBody'
import { AUTO_COLLAPSE_FILE_THRESHOLD } from '../lib/diff-filters'
import { changeRequestShortNoun } from '../lib/inline-thread-helpers'
import { selectThreadDiffScopeSelection, useDiffScopeStore } from '../state/diff-scope-store'
import { useBaseRefChoices } from './useBaseRefChoices'
import { useCommitPaths } from './useCommitPaths'
import { useDiffGitWorkflow } from './useDiffGitWorkflow'
import { useDiffPanelGitActions } from './useDiffPanelGitActions'
import { buildBaseRefControl, buildDiffPanelLocalActions } from './useDiffPanelLocalActions'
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

function resolveActiveChangeRequest(
  activeHiveGroup: ReturnType<typeof useHiveDiffRollup>['extraGroups'][number] | null,
  hiveRollup: ReturnType<typeof useHiveDiffRollup>,
  vcsStatus: ReturnType<typeof useDiffGitWorkflow>['vcsStatus'],
) {
  const link = activeHiveGroup?.source.changeRequest ?? hiveRollup.primaryChangeRequest ?? null
  const url = link?.identity.url ?? vcsStatus?.changeRequest?.url ?? null
  const provider = link?.identity.provider ?? vcsStatus?.sourceControlHost?.provider ?? null
  return { url, noun: changeRequestShortNoun(provider) }
}

function resolveActiveWorktree(
  activeHiveGroup: ReturnType<typeof useHiveDiffRollup>['extraGroups'][number] | null,
  hiveRollup: ReturnType<typeof useHiveDiffRollup>,
  workingPath: WorkingPath | null,
) {
  if (activeHiveGroup?.source.kind === 'local') {
    return {
      workingPath: activeHiveGroup.source.workingPath,
      running: activeHiveGroup.source.hasRunningWorker,
    }
  }
  const running = hiveRollup.sources.some(
    (source) => source.kind === 'local' && source.isPrimary && source.hasRunningWorker,
  )
  return { workingPath, running }
}

function resolveActiveHiveContext(input: {
  readonly isAllScope: boolean
  readonly activeHiveGroupId: string | null
  readonly hiveRollup: ReturnType<typeof useHiveDiffRollup>
  readonly workingPath: WorkingPath | null
  readonly vcsStatus: ReturnType<typeof useDiffGitWorkflow>['vcsStatus']
}) {
  const { isAllScope, activeHiveGroupId, hiveRollup, workingPath, vcsStatus } = input
  const activeHiveGroup =
    isAllScope && activeHiveGroupId !== null
      ? (hiveRollup.extraGroups.find((group) => group.source.id === activeHiveGroupId) ?? null)
      : null
  const changeRequest = resolveActiveChangeRequest(activeHiveGroup, hiveRollup, vcsStatus)
  const worktree = resolveActiveWorktree(activeHiveGroup, hiveRollup, workingPath)
  return {
    activeHiveGroup,
    activeChangeRequestUrl: changeRequest.url,
    changeRequestNoun: changeRequest.noun,
    activeWorkingPath: worktree.workingPath,
    activeWorktreeRunning: worktree.running,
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

function buildBodyExtras(input: {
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
    remoteThreads: input.activeContext.activeChangeRequestUrl ? input.inlineThreads : null,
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

function resolvePreferredBaseRef(
  workflow: ReturnType<typeof useDiffGitWorkflow>,
  fallback: string | null,
) {
  return workflow.vcsStatus?.changeRequest?.baseRef ?? fallback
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
  const [activeHiveGroupId, setActiveHiveGroupId] = useState<string | null>(null)
  const [preferredBaseRef, setPreferredBaseRef] = useState<string | null>(null)

  const workflow = useDiffGitWorkflow({
    session,
    sessionId,
    workingPath,
    refreshToken,
    refreshDiff: () => Promise.resolve(),
    showToast,
  })
  const displayed = useDisplayedDiff({
    sessionId,
    workingPath,
    selection,
    refreshToken,
    preferredBaseRef: resolvePreferredBaseRef(workflow, preferredBaseRef),
  })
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
    refreshToken,
  })
  if (hiveRollup.preferredBaseRef !== preferredBaseRef) {
    setPreferredBaseRef(hiveRollup.preferredBaseRef)
  }
  useReconcileTurnSelection(scopeKey, turns)

  const canMutateLocal = selection.kind === 'unstaged' || selection.kind === 'all'
  const gitActions = useDiffPanelGitActions({
    workingPath,
    fallbackHasChanges: canMutateLocal && displayed.fileDiffs.length > 0,
    canMutateWorkingTree: canMutateLocal,
    refreshDiff: displayed.refreshDiff,
  })
  const activeContext = resolveActiveHiveContext({
    isAllScope: selection.kind === 'all',
    activeHiveGroupId,
    hiveRollup,
    workingPath,
    vcsStatus: workflow.vcsStatus,
  })
  const inlineThreads = useInlineChangeRequestThreads({
    url: activeContext.activeChangeRequestUrl,
    refreshToken,
  })
  const { localFileActions, hunkActions } = buildDiffPanelLocalActions({
    canMutateLocal,
    activeWorkingPath: activeContext.activeWorkingPath,
    activeHiveGroup: activeContext.activeHiveGroup,
    activeWorktreeRunning: activeContext.activeWorktreeRunning,
    gitStatus: gitActions.gitStatus,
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
