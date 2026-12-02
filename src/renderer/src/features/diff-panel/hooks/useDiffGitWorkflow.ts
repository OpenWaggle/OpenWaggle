import type { SessionId, WorkingPath } from '@shared/types/brand'
import type { GitStackedAction } from '@shared/types/git'
import type { SessionDetail } from '@shared/types/session'
import { useState } from 'react'
import { useCombinedVcsStatus, useStackedGitActions } from '@/features/git'
import { useGit } from '@/features/git/hooks'

/**
 * The panel's Git workflow: VCS status, the quick action's stacked actions, the commit-message
 * dialog and the change request composer, and the refresh after each.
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
    refreshAfterAction,
  }
}
