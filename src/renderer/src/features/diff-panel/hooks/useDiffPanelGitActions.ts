import type { WorkingPath } from '@shared/types/brand'
import type { GitWorkingTreeItemAction, GitWorkingTreeMutationResult } from '@shared/types/git'
import { useEffect, useRef, useState } from 'react'
import { selectWorkingTreeStatus, useGitStore } from '@/features/git'
import { api } from '@/shared/lib/ipc'
import { ipcFailureMessage } from '@/shared/lib/ipc-error-message'
import { useUIStore } from '@/shell/ui-store'

interface UseDiffPanelGitActionsOptions {
  readonly workingPath: WorkingPath | null
  readonly fallbackHasChanges: boolean
  /** Working-tree mutations are only valid when showing the working tree or All scope. */
  readonly canMutateWorkingTree: boolean
  readonly refreshDiff: (workingPath: WorkingPath) => Promise<void>
  /** Called when a mutation targets a Worker worktree outside the primary path. */
  readonly onExternalTreeMutated?: (workingPath: WorkingPath) => void
}

export function useDiffPanelGitActions({
  workingPath,
  fallbackHasChanges,
  canMutateWorkingTree,
  refreshDiff,
  onExternalTreeMutated,
}: UseDiffPanelGitActionsOptions) {
  const [isActionRunning, setIsActionRunning] = useState(false)
  const currentWorkingPath = useRef(workingPath)
  useEffect(() => {
    currentWorkingPath.current = workingPath
  }, [workingPath])
  /*
   * This is a WORKING path: for a worktree-mode session it is the Session worktree, not
   * the opened checkout. These are the destructive actions, so the distinction is the
   * difference between staging the agent's work and touching the user's own checkout.
   */
  const gitStatus = useGitStore((state) => selectWorkingTreeStatus(state, workingPath).status)
  const refreshGitStatus = useGitStore((state) => state.refreshStatus)
  const showToast = useUIStore((state) => state.showToast)

  async function executeGitAction(
    workingPathToMutate: WorkingPath,
    action: (path: WorkingPath) => Promise<GitWorkingTreeMutationResult>,
    fallbackError: string,
  ) {
    const primaryAtStart = currentWorkingPath.current
    try {
      const result = await action(workingPathToMutate)
      if (currentWorkingPath.current !== primaryAtStart) return
      if (!result.ok && result.code === 'cancelled') return
      const isPrimaryTarget = workingPathToMutate === primaryAtStart
      await Promise.all([
        refreshGitStatus(workingPathToMutate),
        isPrimaryTarget ? refreshDiff(workingPathToMutate) : Promise.resolve(),
      ])
      if (!isPrimaryTarget) onExternalTreeMutated?.(workingPathToMutate)
      if (currentWorkingPath.current !== primaryAtStart) return
      showToast(result.message, result.ok ? 'success' : 'error')
    } catch (error) {
      if (currentWorkingPath.current !== primaryAtStart) return
      showToast(ipcFailureMessage(error, fallbackError), 'error')
    }
  }

  function handleRevertAll() {
    if (!workingPath || isActionRunning) return

    setIsActionRunning(true)
    void executeGitAction(
      workingPath,
      (path) => api.revertAllGitChanges(path),
      'Failed to revert working-tree changes.',
    ).finally(() => {
      setIsActionRunning(false)
    })
  }

  function handleStageAll() {
    if (!workingPath || isActionRunning) return

    setIsActionRunning(true)
    void executeGitAction(
      workingPath,
      (path) => api.stageAllGitChanges(path),
      'Failed to stage working-tree changes.',
    ).finally(() => {
      setIsActionRunning(false)
    })
  }

  function mutateItem(
    action: GitWorkingTreeItemAction,
    filePath: string,
    patch?: string,
    targetWorkingPath?: WorkingPath,
  ) {
    const pathToUse = targetWorkingPath ?? workingPath
    if (!pathToUse || isActionRunning || !('mutateGitWorkingTree' in api)) return

    setIsActionRunning(true)
    void executeGitAction(
      pathToUse,
      (path) =>
        api.mutateGitWorkingTree(path, {
          action,
          filePath,
          ...(patch === undefined ? {} : { patch }),
        }),
      `Failed to update ${filePath}.`,
    ).finally(() => {
      setIsActionRunning(false)
    })
  }

  return {
    gitStatus,
    canRevertAll:
      canMutateWorkingTree &&
      workingPath !== null &&
      (gitStatus ? !gitStatus.clean : fallbackHasChanges),
    canStageAll:
      canMutateWorkingTree &&
      workingPath !== null &&
      (gitStatus ? gitStatus.changedFiles.some((file) => file.unstaged) : fallbackHasChanges),
    isActionRunning,
    handleRevertAll,
    handleStageAll,
    handleStageFile: (filePath: string, targetPath?: WorkingPath) =>
      mutateItem('stage-file', filePath, undefined, targetPath),
    handleUnstageFile: (filePath: string, targetPath?: WorkingPath) =>
      mutateItem('unstage-file', filePath, undefined, targetPath),
    handleRevertFile: (filePath: string, targetPath?: WorkingPath) =>
      mutateItem('revert-file', filePath, undefined, targetPath),
    handleStageHunk: (filePath: string, patch: string, targetPath?: WorkingPath) =>
      mutateItem('stage-hunk', filePath, patch, targetPath),
    handleUnstageHunk: (filePath: string, patch: string, targetPath?: WorkingPath) =>
      mutateItem('unstage-hunk', filePath, patch, targetPath),
    handleRevertHunk: (filePath: string, patch: string, targetPath?: WorkingPath) =>
      mutateItem('revert-hunk', filePath, patch, targetPath),
  }
}
