import { chatFolderOf } from '@shared/domain/chat-session'
import { useState } from 'react'
import { insertComposerInvocation } from '@/features/composer/lib'
import { useComposerActionStore } from '@/features/composer/state'
import { invalidateVcsStatus, useCombinedVcsStatus, useStackedGitActions } from '@/features/git'
import { useGit } from '@/features/git/hooks'
import { terminalOwnerContext, useTerminalCommands } from '@/features/terminal'
import { api } from '@/shared/lib/ipc'
import { createRendererLogger } from '@/shared/lib/logger'
import { toggleTerminalElsewhere } from '@/shared/lib/right-panel-surfaces'
import { useUIStore } from '@/shell/ui-store'
import { useSessionResourceCatalog } from '../hooks/useSessionResources'
import {
  resolveSessionSummaryGitAction,
  type SessionSummaryGitAction,
} from '../model/session-summary-git-action'
import type { SessionSummaryHubInput } from './session-summary-hub-types'
import { useChangeRequestOpener } from './use-change-request-opener'
import {
  usePersistedSummaryDisclosure,
  useSessionSummaryPanelLifecycle,
} from './use-session-summary-panel-lifecycle'

const logger = createRendererLogger('session-summary')
const SESSION_SUMMARY_RESOURCE_PAGE_SIZE = 6
const SESSION_SUMMARY_CHANGE_REQUEST_PAGE_SIZE = 50
/**
 * The Workspace section was named Environment before ADR 0080. Its saved open or closed state
 * keeps the old storage key, so a Summary the user collapsed stays collapsed after the update.
 */
const WORKSPACE_DISCLOSURE_STORAGE_KEY = 'environment'

function runSessionQuickAction(input: {
  readonly quickAction: SessionSummaryGitAction
  readonly openCommand: () => void
  readonly refreshStatus: () => void
}) {
  if (input.quickAction.disabled) return
  if (input.quickAction.kind === 'refresh_status') {
    input.refreshStatus()
    return
  }
  if (input.quickAction.kind === 'run_action') input.openCommand()
}

function sessionTerminal(session: SessionSummaryHubInput['session']) {
  if (session === null) return null
  const owner = terminalOwnerContext(session, session.projectPath ?? null)
  return owner.defaultCwd === null || owner.ownerKey.length === 0
    ? null
    : { ownerKey: owner.ownerKey, cwd: owner.defaultCwd }
}

/** How this Session's change requests open, and the terminal its source-control sign-in uses. */
function useSessionChangeRequestAccess(input: SessionSummaryHubInput, enabled: boolean) {
  const session = input.session
  const changeRequestOpener = useChangeRequestOpener({
    sessionId: session ? String(session.id) : null,
    projectPath: session?.projectPath ?? null,
    enabled: enabled && session !== null,
    onOpenInspector: input.onOpenChangeRequest ?? (() => {}),
  })
  return { changeRequestOpener, sourceControlTerminal: sessionTerminal(session) }
}

/** The Session pop-out has no Terminal: its controller gives the Session back with one open. */
function summaryTerminalToggle(toggleTerminal: () => void) {
  return () => {
    if (!toggleTerminalElsewhere()) toggleTerminal()
  }
}

/** The loaded branch list, only while it belongs to the repository on screen. */
function repositoryBranches(git: ReturnType<typeof useGit>) {
  const matches = git.repositoryPath !== null && git.branchesRepositoryPath === git.repositoryPath
  return matches ? (git.branches?.branches ?? []) : []
}

function useSessionSummaryGitController(input: SessionSummaryHubInput, panelVisible: boolean) {
  const [composerOpen, setComposerOpen] = useState(false)
  const [commitCommandOpen, setCommitCommandOpen] = useState(false)
  const showToast = useUIStore((state) => state.showToast)
  const { toggleTerminal } = useTerminalCommands()
  const diffRefreshKey = useUIStore((state) => state.diffRefreshKey)
  const git = useGit()
  const branches = repositoryBranches(git)
  const vcsVisible = panelVisible || composerOpen || commitCommandOpen
  const combined = useCombinedVcsStatus(
    vcsVisible ? git.workingPath : null,
    `${String(input.messageCount)}:${String(diffRefreshKey)}`,
  )
  const stackedActions = useStackedGitActions({
    workingPath: git.workingPath,
    ...(input.session?.id === undefined ? {} : { sessionId: input.session?.id }),
    onCompleted: () => {
      void combined.refresh()
      if (git.workingPath) void git.refreshStatus(git.workingPath)
    },
  })
  const changeRequestAccess = useSessionChangeRequestAccess(input, vcsVisible)
  const quickAction = resolveSessionSummaryGitAction(
    combined.status,
    stackedActions.isRunning,
    combined.localState,
    git.status?.ahead ?? 0,
  )

  const recheckSourceControl = async () => {
    // The Host caches remote status for a while; a fresh sign-in must not read the old answer.
    const workingPath = git.workingPath
    if (!workingPath) {
      await combined.refresh()
      return
    }
    await api.refreshSourceControlStatus(workingPath).catch((error: unknown) => {
      logger.warn('Could not drop the source-control status cache', { error: String(error) })
    })
    // Every surface showing this tree re-reads, this Summary included.
    await invalidateVcsStatus(workingPath)
  }

  const refreshGitStatus = () => {
    if (git.workingPath) void git.refreshStatus(git.workingPath)
    void combined.refresh()
  }

  const openCommitCommand = () => {
    setCommitCommandOpen(true)
    if (!git.status && !git.isLoading) refreshGitStatus()
  }

  const selectBranch = async (branch: string) => {
    if (!git.workingPath || !git.repositoryPath) return false
    const result = await git.checkoutBranch(git.workingPath, git.repositoryPath, { name: branch })
    showToast(result.message, result.ok ? 'success' : 'error')
    if (result.ok) void combined.refresh()
    return result.ok
  }
  const createBranch = async (branch: string) => {
    if (!git.workingPath || !git.repositoryPath) return false
    const result = await git.createBranch(git.workingPath, git.repositoryPath, {
      name: branch,
      checkout: true,
    })
    showToast(result.message, result.ok ? 'success' : 'error')
    if (result.ok) void combined.refresh()
    return result.ok
  }
  const completeChangeRequest = () => {
    void combined.refresh()
    if (git.workingPath) void git.refreshStatus(git.workingPath)
  }
  return {
    workspace: {
      workspaceKind: input.session?.workspaceKind ?? 'local',
      workingPath: git.workingPath,
      gitStatus: git.status,
      vcsStatus: combined.status,
      remoteVcsState: combined.remoteState,
      localVcsState: combined.localState,
      localVcsProblem: combined.localProblem,
      branches,
      branchBusy: git.isBranchActionRunning,
      branchError: git.error,
      onOpenDiff: input.onOpenDiff,
      onCreateChangeRequest: () => setComposerOpen(true),
      ...changeRequestAccess,
      onToggleTerminal: summaryTerminalToggle(toggleTerminal),
      onRefreshBranches: () => void git.refreshBranches(git.repositoryPath),
      onRefreshVcsStatus: () => void combined.refresh(),
      onRecheckSourceControl: recheckSourceControl,
      onSelectBranch: selectBranch,
      onCreateBranch: createBranch,
      quickAction,
      onQuickAction: () =>
        runSessionQuickAction({
          quickAction,
          openCommand: openCommitCommand,
          refreshStatus: () => void combined.refresh(),
        }),
    },
    dialogs: {
      composerOpen,
      closeComposer: () => setComposerOpen(false),
      completeChangeRequest,
      workingPath: git.workingPath,
      gitStatus: git.status,
      gitStatusError: git.statusError,
      refreshGitStatus,
      vcsStatus: combined.status,
      remoteVcsState: combined.remoteState,
      branches,
      commitCommandOpen,
      commitCommandRunning: stackedActions.isRunning,
      commitCommandProgress: stackedActions.progress,
      closeCommitCommand: () => setCommitCommandOpen(false),
      runCommitCommand: stackedActions.run,
      cancelCommitCommand: stackedActions.cancel,
    },
  }
}

function useSessionSummaryResourceController(
  sessionId: string,
  hasSession: boolean,
  activeBranchId: string | null,
  activePathNodeIds: readonly string[],
  summaryVisible: boolean,
) {
  const requestFilePicker = useComposerActionStore((state) => state.requestFilePicker)
  const openResourceViewer = useUIStore((state) => state.openResourceViewer)
  const sources = useSessionResourceCatalog(hasSession ? sessionId : null, 'sources', {
    activeBranchId,
    enabled: summaryVisible,
    pageSize: SESSION_SUMMARY_RESOURCE_PAGE_SIZE,
    pathNodeIds: activePathNodeIds,
  })
  const outputs = useSessionResourceCatalog(hasSession ? sessionId : null, 'outputs', {
    activeBranchId,
    enabled: summaryVisible,
    pageSize: SESSION_SUMMARY_RESOURCE_PAGE_SIZE,
    pathNodeIds: activePathNodeIds,
  })
  const changeRequests = useSessionResourceCatalog(
    hasSession ? sessionId : null,
    'change-requests',
    {
      activeBranchId,
      enabled: summaryVisible,
      pageSize: SESSION_SUMMARY_CHANGE_REQUEST_PAGE_SIZE,
      pathNodeIds: activePathNodeIds,
    },
  )
  const all = [
    ...new Map(
      [...sources.resources, ...outputs.resources].map((item) => [item.id, item]),
    ).values(),
  ]

  return {
    all,
    changeRequests: changeRequests.resources,
    failed: sources.isError || outputs.isError || changeRequests.isError,
    retry: () => {
      void sources.refetch()
      void outputs.refetch()
      void changeRequests.refetch()
    },
    outputs: outputs.resources,
    outputCount: outputs.total,
    sources: sources.resources,
    sourceCount: sources.total,
    openImage: (resourceId: string) => openResourceViewer(sessionId, resourceId),
    attachSource: () => requestFilePicker(sessionId),
    referenceSource: () => insertComposerInvocation('@'),
  }
}

export function useSessionSummaryHubController(input: SessionSummaryHubInput) {
  const sessionId = input.session ? String(input.session.id) : 'none'
  const panel = useSessionSummaryPanelLifecycle(input, sessionId)
  const workspace = usePersistedSummaryDisclosure(sessionId, WORKSPACE_DISCLOSURE_STORAGE_KEY, true)
  const changeRequests = usePersistedSummaryDisclosure(sessionId, 'change-requests', true)
  const outputs = usePersistedSummaryDisclosure(sessionId, 'outputs', false)
  const sources = usePersistedSummaryDisclosure(sessionId, 'sources', false)
  const sessionGit = useSessionSummaryGitController(input, panel.visible)
  // A Chat works in its own folder, which has no Git (ADR 0076).
  const workingPath = sessionGit.workspace.workingPath ?? chatFolderOf(input.session)
  const git = { ...sessionGit, workspace: { ...sessionGit.workspace, workingPath } }
  const resources = useSessionSummaryResourceController(
    sessionId,
    input.session !== null,
    input.activeBranchId ?? null,
    input.activePathNodeIds ?? [],
    panel.visible,
  )

  return {
    sessionId,
    panel,
    disclosures: { workspace, changeRequests, outputs, sources },
    git,
    resources,
  }
}

export type SessionSummaryHubController = ReturnType<typeof useSessionSummaryHubController>
