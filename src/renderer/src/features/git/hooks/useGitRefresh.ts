import type { RepositoryPath, WorkingPath } from '@shared/types/brand'
import { useEffect } from 'react'
import { isTerminalTransportEvent } from '@/features/chat/lib'
import { subscribeAgentEvents } from '@/shared/lib/agent-event-hub'
import { api } from '@/shared/lib/ipc'
import { useUIStore } from '@/shell/ui-store'

const DELAY_MS = 500

interface UseGitRefreshOptions {
  /** Working tree whose status is refreshed: the active session's Session worktree in worktree mode. */
  readonly workingPath: WorkingPath | null
  /** Repository the branch list belongs to. */
  readonly repositoryPath: RepositoryPath | null
  readonly refreshGitStatus: (workingPath: WorkingPath | null) => Promise<void>
  readonly refreshGitBranches: (repositoryPath: RepositoryPath | null) => Promise<void>
}

/**
 * Subscribes to agent runtime events and window focus to trigger debounced git
 * status/branch refreshes and diff-panel re-fetches.
 *
 * This is what makes the agent's work appear without the user asking: a terminal
 * transport event means a turn finished, so whatever the agent did to the working
 * tree is now visible. Status refreshes the **working path** and the branch list the
 * repository path — refreshing status for the project would report on the primary
 * checkout while the agent was editing a Session worktree (ADR 0018).
 */
export function useGitRefresh({
  workingPath,
  repositoryPath,
  refreshGitStatus,
  refreshGitBranches,
}: UseGitRefreshOptions) {
  const bumpDiffRefreshKey = useUIStore((s) => s.bumpDiffRefreshKey)

  // Debounced git refresh for runtime events
  useEffect(() => {
    let refreshTimer: ReturnType<typeof setTimeout> | null = null

    // The Session's transcript is re-read when its Run settles (`agent:run-completed`); reading
    // it again on the transport event fetched the whole detail twice per Run (D5).
    const unsubscribe = subscribeAgentEvents(({ event }) => {
      if (!isTerminalTransportEvent(event)) return
      if (workingPath !== null || repositoryPath !== null) {
        if (refreshTimer) clearTimeout(refreshTimer)
        refreshTimer = setTimeout(() => {
          refreshTimer = null
          void Promise.all([refreshGitStatus(workingPath), refreshGitBranches(repositoryPath)])
          bumpDiffRefreshKey()
        }, DELAY_MS)
      }
    })

    return () => {
      unsubscribe()
      if (refreshTimer) clearTimeout(refreshTimer)
    }
  }, [bumpDiffRefreshKey, workingPath, repositoryPath, refreshGitBranches, refreshGitStatus])

  /*
   * Converge on invalidations broadcast by the main process. Any window that
   * mutates a working tree makes every window watching that same tree refetch, so
   * two windows on one worktree agree without the user pressing anything. Scoped by
   * path: an unrelated tree's staging must not make this session re-run a diff.
   */
  useEffect(() => {
    return api.onGitWorkingTreeChanged(({ workingPath: changedPath }) => {
      if (changedPath !== workingPath && changedPath !== repositoryPath) return
      if (changedPath === workingPath) void refreshGitStatus(workingPath)
      if (changedPath === repositoryPath) void refreshGitBranches(repositoryPath)
      bumpDiffRefreshKey()
    })
  }, [workingPath, repositoryPath, refreshGitStatus, refreshGitBranches, bumpDiffRefreshKey])

  // Refresh git status + diff panel when the window regains focus, and when the Session Host
  // asks for a resync: a status it refused while stopping stays on screen until read again.
  useEffect(() => {
    function refreshAll() {
      if (workingPath === null && repositoryPath === null) return
      void Promise.all([refreshGitStatus(workingPath), refreshGitBranches(repositoryPath)])
      bumpDiffRefreshKey()
    }
    window.addEventListener('focus', refreshAll)
    const unsubscribeResync = api.onSessionHostResyncRequired(refreshAll)
    return () => {
      window.removeEventListener('focus', refreshAll)
      unsubscribeResync()
    }
  }, [bumpDiffRefreshKey, workingPath, repositoryPath, refreshGitBranches, refreshGitStatus])
}
