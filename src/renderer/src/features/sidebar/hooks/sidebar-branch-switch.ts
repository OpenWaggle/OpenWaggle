import {
  SessionBranchId,
  SessionId,
  SessionNodeId,
  type SupportedModelId,
} from '@shared/types/brand'
import type { SessionBranch, SessionWorkspaceSelection } from '@shared/types/session'
import type { useNavigate } from '@tanstack/react-router'
import { sessionModelActionableAfterReload } from '@/features/chat/lib'
import { useBranchSummaryStore, useChatStore } from '@/features/chat/state'
import { api } from '@/shared/lib/ipc'

export interface SidebarBranchSwitchDeps {
  readonly activeSessionId: SessionId | null
  readonly clearDraftBranchForSession: (sessionId: SessionId) => void
  readonly navigate: ReturnType<typeof useNavigate>
  readonly refreshSessionWorkspace: (
    sessionId: SessionId,
    selection?: SessionWorkspaceSelection,
  ) => Promise<void>
  readonly defaultModel: SupportedModelId
  readonly showToast: (message: string) => void
  readonly formatFailure: (failed: string, error: unknown) => string
}

function navigateToSessionBranch(
  deps: SidebarBranchSwitchDeps,
  sessionId: string,
  branch: SessionBranch,
) {
  const targetBranchId = String(branch.id)
  const headNodeId = branch.headNodeId ? String(branch.headNodeId) : null

  void deps.navigate({
    to: '/sessions/$sessionId',
    params: { sessionId },
    search: (previous) => {
      const { node: _node, ...rest } = previous
      return headNodeId
        ? { ...rest, branch: targetBranchId, node: headNodeId }
        : { ...rest, branch: targetBranchId }
    },
  })

  return { headNodeId, targetBranchId }
}

function refreshBranchWorkspace(
  deps: SidebarBranchSwitchDeps,
  sessionId: SessionId,
  branchId: string,
  nodeId: SessionNodeId,
) {
  void deps.refreshSessionWorkspace(sessionId, {
    branchId: SessionBranchId(branchId),
    nodeId,
  })
}

export async function switchSessionBranch(
  deps: SidebarBranchSwitchDeps,
  sessionId: string,
  branch: SessionBranch,
) {
  const targetSessionId = SessionId(sessionId)
  try {
    const detail =
      useChatStore.getState().sessionById.get(targetSessionId) ??
      (await api.getSessionDetail(targetSessionId))
    const targetModel = await sessionModelActionableAfterReload(
      detail,
      detail?.executionModel ?? deps.defaultModel,
    )
    if (!targetModel) {
      deps.showToast('Select a model before switching branches.')
      return
    }
    const { headNodeId, targetBranchId } = navigateToSessionBranch(deps, sessionId, branch)

    useBranchSummaryStore.getState().clearPrompt()
    if (deps.activeSessionId) deps.clearDraftBranchForSession(deps.activeSessionId)
    deps.clearDraftBranchForSession(targetSessionId)
    useChatStore.getState().setActiveSession(targetSessionId)

    if (!headNodeId) return

    const targetNodeId = SessionNodeId(headNodeId)
    try {
      await api.navigateSessionTree(targetSessionId, targetModel, targetNodeId, {
        summarize: false,
      })
    } finally {
      refreshBranchWorkspace(deps, targetSessionId, targetBranchId, targetNodeId)
    }
  } catch (error) {
    deps.showToast(deps.formatFailure('Failed to switch session branch', error))
  }
}
