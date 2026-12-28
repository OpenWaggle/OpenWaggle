import type { SupportedModelId } from '@shared/types/brand'
import { SessionBranchId, SessionId, SessionNodeId } from '@shared/types/brand'
import type {
  SessionBranch,
  SessionSummary,
  SessionTree,
  SessionWorkspaceSelection,
} from '@shared/types/session'
import type { useNavigate } from '@tanstack/react-router'
import { sessionModelActionableAfterReload } from '@/features/chat/lib'
import { useBranchSummaryStore, useChatStore } from '@/features/chat/state'
import { useComposerStore } from '@/features/composer/state'
import {
  beginBranchArchive,
  beginBranchesCollapse,
  beginBranchRename,
} from '@/features/sessions/state'
import { refreshAfterCommittedSessionMutation } from '@/queries/committed-session-refresh'
import { attempt } from '@/shared/lib/async-outcome'
import { api } from '@/shared/lib/ipc'
import { sessionOperationFailureMessage } from '@/shared/lib/session-operation-failure'
import { errorMessage } from './sidebar-action-utils'

type Navigate = ReturnType<typeof useNavigate>

interface SidebarBranchActionDeps {
  readonly activeBranchId: SessionTree['session']['lastActiveBranchId']
  readonly activeSessionId: SessionId | null
  readonly archiveSession: (sessionId: SessionId) => void
  readonly clearDraftBranchForSession: (sessionId: SessionId) => void
  readonly navigate: Navigate
  readonly refreshAfterSessionMutation: (sessionId: SessionId) => Promise<void>
  readonly refreshSessionWorkspace: (
    sessionId: SessionId,
    selection?: SessionWorkspaceSelection,
  ) => Promise<void>
  /** The global settings default — the fallback for a historical session without a profile. */
  readonly defaultModel: SupportedModelId
  readonly sessions: readonly SessionSummary[]
  readonly showToast: (message: string) => void
  /** A Sidebar page is open (ADR 0093), read when an archive settles: the reader stays on it. */
  readonly isOnSidebarPage: () => boolean
}

function navigateToSessionBranch(
  deps: SidebarBranchActionDeps,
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
  deps: SidebarBranchActionDeps,
  sessionId: SessionId,
  branchId: string,
  nodeId: SessionNodeId,
) {
  void deps.refreshSessionWorkspace(sessionId, {
    branchId: SessionBranchId(branchId),
    nodeId,
  })
}

async function switchSessionBranch(
  deps: SidebarBranchActionDeps,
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
    deps.showToast(sessionOperationFailureMessage('Failed to switch session branch', error))
  }
}

function navigateToMainBranchAfterArchive(deps: SidebarBranchActionDeps, sessionId: string) {
  const session = deps.sessions.find((item) => String(item.id) === sessionId)
  const mainBranch = session?.branches?.find((branch) => branch.isMain)
  if (mainBranch) {
    void switchSessionBranch(deps, sessionId, mainBranch)
    return
  }

  void deps.navigate({ to: '/sessions/$sessionId', params: { sessionId } })
}

const branchChangeChains = new Map<string, Promise<void>>()

/**
 * Sends the changes to one branch, or to one Session's branch rows, to the Host one after another,
 * so rapid renames or toggles end at the last one made.
 */
function inBranchChangeOrder(key: string, change: () => Promise<void>) {
  const previous = branchChangeChains.get(key)
  // With none waiting, the change starts now, in the click.
  const next = previous ? previous.then(change, change) : change()
  branchChangeChains.set(key, next)
  const forget = () => {
    if (branchChangeChains.get(key) === next) branchChangeChains.delete(key)
  }
  void next.then(forget, forget)
  return next
}

/** Reads the lists again after the Host answered, so they show what it has. */
async function rereadBranches(deps: SidebarBranchActionDeps, sessionId: SessionId) {
  try {
    await deps.refreshAfterSessionMutation(sessionId)
  } catch (error) {
    deps.showToast(`Failed to refresh sessions: ${errorMessage(error)}`)
  }
}

/**
 * Asks the Host for one branch change shown since the click, then reads the lists again and stops
 * showing it, whatever the Host answered: a refusal is a toast, and the lists then show what the
 * Host kept. `committed` runs only once the Host made the change.
 */
async function settleBranchChange(
  deps: SidebarBranchActionDeps,
  change: {
    readonly sessionId: SessionId
    readonly failure: string
    readonly send: () => Promise<unknown>
    readonly committed?: () => void
    readonly end: () => void
  },
) {
  const sent = await attempt(change.send)
  if (sent.ok) {
    try {
      await refreshAfterCommittedSessionMutation(
        async () => change.committed?.(),
        () => deps.refreshAfterSessionMutation(change.sessionId),
      )
    } catch (error) {
      // The Host made the change; only what follows it here failed.
      deps.showToast(`Failed to refresh sessions: ${errorMessage(error)}`)
    }
  } else {
    deps.showToast(`${change.failure}: ${errorMessage(sent.error)}`)
    await rereadBranches(deps, change.sessionId)
  }
  change.end()
}

function branchKey(sessionId: string, branch: SessionBranch) {
  return `branch\n${sessionId}\n${String(branch.id)}`
}

/**
 * Archive, rename and collapse show at the click, before the Host answers (`settleBranchChange`).
 * Archiving the open branch leaves it for the main branch at the click too; if the Host then
 * refuses, the branch comes back and the reader stays where they are. Its drafts go only once
 * the Host archived it.
 */
export function createSidebarBranchActions(deps: SidebarBranchActionDeps) {
  return {
    archive: (sessionId: string, branch: SessionBranch) => {
      const targetSessionId = SessionId(sessionId)
      // The whole Session goes: its removal is shown at the click (`removeSession`).
      if (branch.isMain) {
        deps.archiveSession(targetSessionId)
        return
      }

      const end = beginBranchArchive(targetSessionId, branch.id)
      // On a Sidebar page nobody is viewing the branch, and opening the Session again shows the
      // branch the Host then names.
      if (deps.activeBranchId === branch.id && !deps.isOnSidebarPage()) {
        navigateToMainBranchAfterArchive(deps, sessionId)
      }
      void inBranchChangeOrder(branchKey(sessionId, branch), () =>
        settleBranchChange(deps, {
          sessionId: targetSessionId,
          failure: 'Failed to archive branch',
          send: () => api.archiveSessionBranch(targetSessionId, branch.id),
          committed: () =>
            useComposerStore.getState().clearScopedDraftsForBranch(sessionId, String(branch.id)),
          end,
        }),
      )
    },
    rename: (sessionId: string, branch: SessionBranch, name: string) => {
      const targetSessionId = SessionId(sessionId)
      const end = beginBranchRename(targetSessionId, branch.id, name)
      void inBranchChangeOrder(branchKey(sessionId, branch), () =>
        settleBranchChange(deps, {
          sessionId: targetSessionId,
          failure: 'Failed to rename branch',
          send: () => api.renameSessionBranch(targetSessionId, branch.id, name),
          end,
        }),
      )
    },
    select: (sessionId: string, branch: SessionBranch) => {
      void switchSessionBranch(deps, sessionId, branch)
    },
    toggle: (sessionId: SessionId, collapsed: boolean) => {
      const end = beginBranchesCollapse(sessionId, collapsed)
      void inBranchChangeOrder(`collapse\n${String(sessionId)}`, () =>
        settleBranchChange(deps, {
          sessionId,
          failure: 'Failed to update branch list',
          send: () =>
            api.updateSessionTreeUiState(sessionId, { branchesSidebarCollapsed: collapsed }),
          end,
        }),
      )
    },
  }
}
