import { matchBy } from '@openwaggle/ts-match'
import { chatFolderOf } from '@shared/domain/chat-session'
import type { SessionId } from '@shared/types/brand'
import type { GitCommitSuccess } from '@shared/types/git'
import type { SessionDetail, SessionSummary } from '@shared/types/session'
import { lazy, Suspense, useLayoutEffect, useState } from 'react'
import { useChat } from '@/features/chat/hooks'
import { useComposerProjectPathFrom } from '@/features/chat/state'
import { useDiffRouteNavigation } from '@/features/diff-panel/hooks'
import { useSessionDiffRollupStore } from '@/features/git'
import { useGit } from '@/features/git/hooks'
import {
  isSessionSummaryPanelShown,
  type SessionSummaryPanelState,
  useSessionSummaryUIStore,
} from '@/features/session-summary'
import { useProject, useSessions } from '@/features/sessions/hooks'
import { terminalOwnerContext, useTerminalCommands } from '@/features/terminal'
import { ChatFolderFilesButton } from '@/features/workspace-files'
import { cn } from '@/shared/lib/cn'
import { RIGHT_PANEL_NEEDS_FIRST_MESSAGE } from '@/shared/lib/right-panel-catalog'
import { toggleRightPanelSurface } from '@/shared/lib/right-panel-surfaces'
import { useSidebarDockedOpen } from '@/shared/lib/sidebar-responsive'
import { PanelErrorBoundary } from '@/shared/ui/PanelErrorBoundary'
import { useUIStore } from '@/shell/ui-store'
import { activeSessionRunningWorkerCount } from './active-session-running-workers'
import { headerSessionIdentity } from './HeaderSessionIdentity'
import {
  HeaderGitCapsule,
  HeaderLeft,
  SessionSummaryButton,
  TerminalButton,
} from './HeaderControls'
import { FeedbackButton } from './HeaderFeedbackButton'
import { RightPanelToggleButton } from './right-panel/RightPanelToggleButton'
import { useRightSidebarClaim } from './RightSidebarClaim'

// The commit dialog renders only after the Commit button is pressed (renderer-load B8).
const LazyCommitDialog = lazy(() =>
  import('@/features/git/components').then((module) => ({ default: module.CommitDialog })),
)

function directCommitToast(result: GitCommitSuccess) {
  const outputFailure = result.commitOutput?.ok === false ? result.commitOutput : null
  return {
    message: outputFailure?.message ?? `Commit created: ${result.summary}`,
    variant: outputFailure ? 'error' : undefined,
  } satisfies {
    readonly message: string
    readonly variant: 'error' | undefined
  }
}

function useSessionSummaryToggleFocus(
  activeSessionId: string | null,
  panel: SessionSummaryPanelState | undefined,
) {
  const targetSessionId = useSessionSummaryUIStore((state) => state.toggleFocusTargetSessionId)
  const clearToggleFocus = useSessionSummaryUIStore((state) => state.clearToggleFocus)
  const panelAvailable = panel?.available
  useLayoutEffect(() => {
    if (!activeSessionId || targetSessionId !== activeSessionId || panelAvailable === undefined) {
      return
    }
    if (panelAvailable) {
      document.getElementById(`session-summary-${activeSessionId}-toggle`)?.focus()
    }
    clearToggleFocus(activeSessionId)
  }, [activeSessionId, clearToggleFocus, panelAvailable, targetSessionId])
}

function useHeaderGit(activeSessionId: SessionId | null) {
  const bumpDiffRefreshKey = useUIStore((s) => s.bumpDiffRefreshKey)
  const showToast = useUIStore((s) => s.showToast)
  const git = useGit()
  const [commitOpen, setCommitOpen] = useState(false)

  function handleRefreshGit() {
    // Status follows the session's working tree; the branch list is repository-level.
    void git.refreshStatus(git.workingPath)
    void git.refreshBranches(git.repositoryPath)
    bumpDiffRefreshKey()
  }

  async function handleCommitGit(message: string, amend: boolean, paths: string[]) {
    // Commit into the session tree the user reviewed, never its hidden primary checkout.
    if (!git.workingPath) {
      return {
        ok: false as const,
        code: 'not-git-repo' as const,
        message: 'No project selected.',
      }
    }
    return matchBy
      .promise(
        git.commit(git.workingPath, {
          ...(activeSessionId === null ? {} : { sessionId: activeSessionId }),
          message,
          amend,
          paths,
        }),
        'ok',
      )
      .with(true, (result) => {
        bumpDiffRefreshKey()
        const toast = directCommitToast(result)
        showToast(toast.message, toast.variant)
        return result
      })
      .with(false, (result) => result)
      .exhaustive()
  }

  return { git, commitOpen, setCommitOpen, handleRefreshGit, handleCommitGit }
}

/**
 * The selected Session's title, never another Session's.
 *
 * The Session tree and detail both refresh asynchronously after a switch, and reading the stale
 * tree first showed the previous Session's title over the new transcript. The sidebar catalog
 * already holds the selected Session's title at the moment of the switch (ADR 0036).
 */
function headerTitle(input: {
  readonly activeSessionId: SessionId | null
  /** A draft with no project is a new Chat (ADR 0076). */
  readonly projectPath: string | null
  readonly activeSession: { readonly id: SessionId; readonly title: string } | null
  readonly activeSessionTree: { readonly session: SessionSummary } | null
  readonly sessions: readonly SessionSummary[]
}) {
  const { activeSessionId } = input
  if (!activeSessionId) return input.projectPath === null ? 'New chat' : 'New session'
  if (input.activeSessionTree?.session.id === activeSessionId) {
    return input.activeSessionTree.session.title
  }
  if (input.activeSession?.id === activeSessionId) return input.activeSession.title
  return input.sessions.find((session) => session.id === activeSessionId)?.title ?? 'New session'
}

/**
 * A Chat's terminal opens in its folder; it has no Git to commit or diff (ADR 0076). A new Chat
 * gets its folder with the first message, so its terminal waits for that.
 */
function headerWorkspace(
  activeSessionId: SessionId | null,
  activeSession: SessionDetail | null | undefined,
  projectPath: string | null,
) {
  const newChat = activeSessionId === null && projectPath === null
  return {
    chat: newChat || chatFolderOf(activeSession) !== null,
    terminalFolder: terminalOwnerContext(activeSession ?? null, projectPath).defaultCwd,
    terminalUnavailable: newChat ? RIGHT_PANEL_NEEDS_FIRST_MESSAGE : 'No project selected',
  }
}

function headerGitStatusState(git: {
  readonly isLoading: boolean
  readonly error: string | null
  readonly status: unknown
}) {
  if (git.isLoading) return 'loading'
  if (git.error) return 'error'
  return git.status ? 'ready' : 'unavailable'
}

function useHeaderSessionSummary(activeSessionKey: string | null) {
  const rollupCounts = useSessionDiffRollupStore((s) =>
    activeSessionKey ? (s.bySessionId[activeSessionKey] ?? null) : null,
  )
  const panel = useSessionSummaryUIStore((s) =>
    activeSessionKey ? s.panels[activeSessionKey] : undefined,
  )
  const togglePanel = useSessionSummaryUIStore((s) => s.togglePanel)
  useSessionSummaryToggleFocus(activeSessionKey, panel)
  return { rollupCounts, panel, togglePanel }
}

export function Header() {
  const { activeSession, activeSessionId } = useChat()
  const { activeSessionTree, archivedSessions, sessions } = useSessions()
  const { projectPath: openProjectPath } = useProject()
  // A New chat draft is a Chat while the saved project still names the previous one (ADR 0076).
  const projectPath = useComposerProjectPathFrom(openProjectPath)

  const sidebarOpen = useUIStore((s) => s.sidebarOpen)
  const sidebarDockedOpen = useSidebarDockedOpen(sidebarOpen)

  const toggleSidebar = useUIStore((s) => s.toggleSidebar)
  const openFeedbackModal = useUIStore((s) => s.openFeedbackModal)

  const { git, commitOpen, setCommitOpen, handleRefreshGit, handleCommitGit } =
    useHeaderGit(activeSessionId)
  const { panelOpen: terminalOpen, toggleTerminal } = useTerminalCommands()
  const workspace = headerWorkspace(activeSessionId, activeSession, projectPath)
  const { diffOpen, isChatRoute } = useDiffRouteNavigation()
  const rightPanelOpen = useRightSidebarClaim().claim !== null
  const activeSessionKey = activeSession ? String(activeSession.id) : null
  const {
    rollupCounts,
    panel: sessionSummaryPanel,
    togglePanel: toggleSessionSummary,
  } = useHeaderSessionSummary(activeSessionKey)
  const title = headerTitle({
    activeSessionId,
    projectPath,
    activeSession,
    activeSessionTree,
    sessions,
  })
  const runningWorkers = activeSessionRunningWorkerCount({
    activeSessionId,
    sessions,
    archivedSessions,
    treeSession: activeSessionTree?.session,
  })
  const currentSessionIdentity = headerSessionIdentity(
    [...(activeSessionTree ? [activeSessionTree.session] : []), ...sessions, ...archivedSessions],
    activeSessionId,
    runningWorkers,
  )
  const gitStatusState = headerGitStatusState(git)

  return (
    <>
      <header
        className={cn(
          '@container/header drag-region flex shrink-0 items-center gap-3 overflow-hidden border-b border-border bg-bg-title-bar px-5',
          currentSessionIdentity ? 'h-14' : 'h-12',
        )}
      >
        <HeaderLeft
          projectPath={projectPath}
          sidebarOpen={sidebarDockedOpen}
          sessionId={activeSessionId}
          title={title}
          {...(currentSessionIdentity === undefined
            ? {}
            : { sessionIdentity: currentSessionIdentity })}
          onToggleSidebar={toggleSidebar}
        />

        <div
          data-qa="header-actions"
          {...(workspace.chat || !projectPath ? {} : { 'data-git-status-state': gitStatusState })}
          className="flex shrink-0 items-center gap-1"
        >
          {/* Keyed by Session, so a popover left open never shows another Session's files. */}
          <ChatFolderFilesButton key={String(activeSessionId)} />
          {workspace.chat || !projectPath ? null : (
            <HeaderGitCapsule
              diffOpen={diffOpen}
              isChatRoute={isChatRoute}
              isCommitting={git.isCommitting}
              status={git.status}
              rollupCounts={rollupCounts}
              onToggleDiff={() => toggleRightPanelSurface('changes')}
              onOpenCommit={() => setCommitOpen(true)}
            />
          )}
          <div
            aria-hidden="true"
            className="mx-1 hidden h-3.5 w-px bg-border-light not-first:block"
          />
          <TerminalButton
            open={terminalOpen}
            projectPath={workspace.terminalFolder}
            unavailableTitle={workspace.terminalUnavailable}
            onToggle={toggleTerminal}
          />
          {activeSessionKey && isChatRoute && sessionSummaryPanel?.available ? (
            <SessionSummaryButton
              open={isSessionSummaryPanelShown(activeSessionKey, sessionSummaryPanel)}
              panelId={`session-summary-${activeSessionKey}`}
              suppressed={sessionSummaryPanel.rightSidebarOpen}
              onToggle={() => toggleSessionSummary(activeSessionKey)}
            />
          ) : null}
          <FeedbackButton onOpen={openFeedbackModal} />
          <div aria-hidden="true" className="mx-1 h-3.5 w-px bg-border-light" />
          <RightPanelToggleButton open={rightPanelOpen} disabled={!isChatRoute} />
        </div>
      </header>

      {commitOpen && (
        <PanelErrorBoundary name="Commit">
          <Suspense fallback={null}>
            <LazyCommitDialog
              projectPath={projectPath}
              status={git.status}
              statusError={git.error}
              isRefreshing={git.isLoading}
              isCommitting={git.isCommitting}
              onRefresh={handleRefreshGit}
              onCommit={handleCommitGit}
              onClose={() => setCommitOpen(false)}
            />
          </Suspense>
        </PanelErrorBoundary>
      )}
    </>
  )
}
