import type { SessionId, WorkingPath } from '@shared/types/brand'
import type { GitStackedAction } from '@shared/types/git'
import type { SessionDetail } from '@shared/types/session'
import { useEffect, useState } from 'react'
import { useCombinedVcsStatus, useStackedGitActions } from '@/features/git'
import { useGit } from '@/features/git/hooks'
import { api } from '@/shared/lib/ipc'

/**
 * The panel's Git workflow: VCS status, the quick action's stacked actions, the commit-message
 * dialog, the change request composer, repository publishing, and the refresh after each.
 */
export function useDiffGitWorkflow(input: {
  readonly session: SessionDetail | null
  readonly sessionId: SessionId | null
  readonly workingPath: WorkingPath | null
  readonly refreshToken: number
  readonly refreshDiff: (workingPath: WorkingPath) => Promise<void>
  readonly showToast: (message: string, variant: 'error') => void
}) {
  const { status: vcsStatus, refresh: refreshVcsStatus } = useCombinedVcsStatus(
    input.workingPath,
    input.refreshToken,
  )
  const refreshAfterAction = () => {
    if (input.workingPath) void input.refreshDiff(input.workingPath)
    void refreshVcsStatus()
  }
  const stackedActions = useStackedGitActions({
    workingPath: input.workingPath,
    ...(input.sessionId ? { sessionId: input.sessionId } : {}),
    onCompleted: refreshAfterAction,
  })
  const git = useGit()
  const [pendingCommitAction, setPendingCommitAction] = useState<GitStackedAction | null>(null)
  const [changeRequestOpen, setChangeRequestOpen] = useState(false)
  const [publishOpen, setPublishOpen] = useState(false)
  const [publishHiddenForPath, setPublishHiddenForPath] = useState<string | null>(null)

  /* The checkout the panel shows: its branch and remotes decided the button, so it is what gets published. */
  const publishProjectPath = input.workingPath
  const needsPublishCheck = Boolean(
    publishProjectPath &&
    vcsStatus &&
    !vcsStatus.hasPrimaryRemote &&
    !vcsStatus.hasUpstream &&
    vcsStatus.refName !== null &&
    !vcsStatus.hasWorkingTreeChanges,
  )

  useEffect(() => {
    if (!needsPublishCheck || !publishProjectPath) return
    let cancelled = false
    void api
      .publishRepository({
        action: 'inspect',
        projectPath: publishProjectPath,
        includeOwners: false,
      })
      .then((result) => {
        if (cancelled) return
        const hidden =
          'status' in result &&
          result.status === 'unavailable' &&
          result.reason === 'no-connected-hosts'
        setPublishHiddenForPath(hidden ? publishProjectPath : null)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [needsPublishCheck, publishProjectPath])

  const openChangeRequest = () => {
    if (!input.session || input.session.id !== input.sessionId || !input.workingPath) {
      input.showToast('Open this session before creating its change request.', 'error')
      return
    }
    setChangeRequestOpen(true)
  }
  return {
    vcsStatus,
    stackedActions,
    git,
    pendingCommitAction,
    setPendingCommitAction,
    changeRequestOpen,
    setChangeRequestOpen,
    openChangeRequest,
    publishProjectPath,
    publishOpen,
    setPublishOpen,
    publishAvailable: publishProjectPath === null || publishHiddenForPath !== publishProjectPath,
    refreshAfterAction,
  }
}
