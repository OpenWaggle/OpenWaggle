import type { SessionId } from '@shared/types/brand'
import { useEffect, useLayoutEffect } from 'react'
import { useBackgroundRunMonitor, useChat } from '@/features/chat/hooks'
import { usePopOutDesktopNotifications } from '@/features/desktop-notifications/hooks'
import { useGit, useGitRefresh } from '@/features/git/hooks'
import { installPopOutStoreGuard } from '@/features/session-pop-out/lib'
import {
  useSessionHiveInvalidation,
  useSessionResourceInvalidation,
} from '@/features/session-summary'
import { useSessionStatusMonitor, useSessions } from '@/features/sessions/hooks'
import { useSyntaxThemeCatalogStore } from '@/features/settings'
import { useSessionHostRefresh } from '../useSessionHostRefresh'
import { usePopOutRightPanel } from './usePopOutRightPanel'
import { usePopOutShortcuts } from './usePopOutShortcuts'

/** The branch and status under the composer, read again as Runs settle, as the main window does. */
function usePopOutGit() {
  const { refreshStatus, refreshBranches, workingPath, repositoryPath } = useGit()
  useEffect(() => {
    void refreshStatus(workingPath)
    void refreshBranches(repositoryPath)
  }, [workingPath, repositoryPath, refreshStatus, refreshBranches])
  useGitRefresh({
    workingPath,
    repositoryPath,
    refreshGitStatus: refreshStatus,
    refreshGitBranches: refreshBranches,
  })
}

/**
 * What a Session pop-out mounts in place of the main window's workspace lifecycle
 * (`docs/specs/session-pop-out.md`, "Renderer: the pop-out"): only what one Session's chat needs.
 * No terminal, right panel, Browser preview owner, project or Session link requests, scheduled
 * tasks, setup-action reconciliation or one-time notices: those stay with the main window. Its
 * Right panel controller gives the Session back for a panel it cannot show.
 */
export function usePopOutLifecycle(sessionId: SessionId) {
  // A layout effect, so the guard is in place before any child's effect selects a Session.
  useLayoutEffect(() => installPopOutStoreGuard(sessionId), [sessionId])
  useSessionResourceInvalidation()
  useSessionHiveInvalidation()
  usePopOutDesktopNotifications()
  usePopOutGit()
  usePopOutRightPanel(sessionId)
  usePopOutShortcuts(sessionId)
  const { activeSessionId, loadSessions, refreshSession, updateSessionTitle } = useChat()
  const {
    loadSessions: loadSessionTrees,
    refreshCatalogSessions,
    refreshSessionTree,
  } = useSessions()
  const loadSyntaxResources = useSyntaxThemeCatalogStore((state) => state.load)
  useSessionHostRefresh({
    activeSessionId,
    loadChatSessions: loadSessions,
    loadSessionTrees,
    refreshCatalogSessions,
    refreshSession,
    refreshSessionTree,
    updateSessionTitle,
  })
  // The catalog names the Session and its Hive; the chat store's load reads it once.
  useEffect(() => {
    void loadSessions()
  }, [loadSessions])
  useEffect(() => {
    void loadSyntaxResources(null)
  }, [loadSyntaxResources])
  useEffect(() => {
    void refreshSessionTree(sessionId)
  }, [refreshSessionTree, sessionId])
  useSessionStatusMonitor()
  // A Run already streaming when the Session popped out reconnects only through this monitor.
  useBackgroundRunMonitor()
}
