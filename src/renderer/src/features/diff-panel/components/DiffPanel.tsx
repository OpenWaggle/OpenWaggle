import type { RepositoryPath, SessionId, WorkingPath } from '@shared/types/brand'
import type { GitStackedAction, GitStatusSummary, VcsStatus } from '@shared/types/git'
import type { SessionDetail } from '@shared/types/session'
import { lazy, Suspense, useEffect } from 'react'
import { CommitMessageDialog } from '@/features/git/components'
import { ChangeRequestComposer } from '@/features/session-summary/components'
import type { CommitPaths } from '../hooks/useCommitPaths'
import { useDiffPanelController } from '../hooks/useDiffPanelController'
import { openSessionChangeRequest } from '../lib/open-session-change-request'
import { DiffBottomBar } from './DiffBottomBar'
import { DiffPanelHeader } from './DiffPanelHeader'
import { DiffReviewBody } from './DiffReviewBody'

const LazyPublishRepositoryDialog = lazy(() =>
  import('@/features/repository-publish').then((module) => ({
    default: module.PublishRepositoryDialog,
  })),
)

interface DiffPanelProps {
  session?: SessionDetail | null
  workingPath: WorkingPath | null
  repositoryPath: RepositoryPath | null
  sessionId?: SessionId | null
  onSendMessage: (content: string) => void | Promise<void>
  refreshToken?: number
  onOpenChangeRequest?: (url: string) => void
  /** Reports whether the active diff view is currently loading or refreshing. */
  onRefreshingChange?: (refreshing: boolean) => void
}

const NOTHING_TO_COMMIT_MESSAGE = 'No changes in this working tree to commit.'
const STILL_READING_MESSAGE = 'Still reading this working tree - try again in a moment.'

export function requestStackedAction(input: {
  readonly action: GitStackedAction
  readonly commitPaths: CommitPaths
  readonly run: (action: GitStackedAction, options?: { paths: readonly string[] }) => void
  readonly showToast: (message: string, variant: 'error') => void
  readonly onNeedsMessage: (action: GitStackedAction) => void
  readonly onCreateChangeRequest: () => void
}) {
  if (input.action === 'create_pr' || input.action === 'commit_push_pr') {
    input.onCreateChangeRequest()
    return
  }
  if (!input.action.startsWith('commit')) {
    input.run(input.action, { paths: input.commitPaths.paths })
    return
  }
  if (input.commitPaths.error !== null) {
    input.showToast(`Could not read this working tree: ${input.commitPaths.error}`, 'error')
    return
  }
  if (input.commitPaths.isLoading) {
    input.showToast(STILL_READING_MESSAGE, 'error')
    return
  }
  if (input.commitPaths.paths.length === 0) input.showToast(NOTHING_TO_COMMIT_MESSAGE, 'error')
  else input.onNeedsMessage(input.action)
}

interface DiffPanelDialogsInput {
  readonly session: SessionDetail | null
  readonly workingPath: WorkingPath | null
  readonly publishProjectPath: string | null
  readonly gitStatus: GitStatusSummary | null
  readonly vcsStatus: VcsStatus | null
  readonly commitPaths: CommitPaths
  readonly pendingCommitAction: GitStackedAction | null
  readonly changeRequestOpen: boolean
  readonly publishOpen: boolean
  readonly setPendingCommitAction: (action: GitStackedAction | null) => void
  readonly setChangeRequestOpen: (open: boolean) => void
  readonly setPublishOpen: (open: boolean) => void
  readonly run: (
    action: GitStackedAction,
    options?: { readonly paths?: readonly string[]; readonly commitMessage?: string },
  ) => void
  readonly onCompleted: () => void
}

function DiffPanelDialogs({ input }: { readonly input: DiffPanelDialogsInput }) {
  return (
    <>
      <CommitMessageDialog
        open={input.pendingCommitAction !== null}
        fileCount={input.commitPaths.changedFileCount}
        onCancel={() => input.setPendingCommitAction(null)}
        onConfirm={(commitMessage) => {
          const action = input.pendingCommitAction
          input.setPendingCommitAction(null)
          if (action) input.run(action, { paths: input.commitPaths.paths, commitMessage })
        }}
      />
      {input.changeRequestOpen && input.session && input.workingPath ? (
        <ChangeRequestComposer
          session={input.session}
          workingPath={input.workingPath}
          gitStatus={input.gitStatus}
          vcsStatus={input.vcsStatus}
          onClose={() => input.setChangeRequestOpen(false)}
          onCompleted={input.onCompleted}
        />
      ) : null}
      {input.publishOpen && input.publishProjectPath ? (
        <Suspense fallback={null}>
          <LazyPublishRepositoryDialog
            projectPath={input.publishProjectPath}
            onClose={() => input.setPublishOpen(false)}
            onPublished={input.onCompleted}
          />
        </Suspense>
      ) : null}
    </>
  )
}

function useReportDiffRefreshing(
  isLoading: boolean,
  onRefreshingChange: ((refreshing: boolean) => void) | undefined,
) {
  useEffect(() => {
    onRefreshingChange?.(isLoading)
    return () => onRefreshingChange?.(false)
  }, [isLoading, onRefreshingChange])
}

export function DiffPanel({
  session = null,
  workingPath,
  repositoryPath,
  sessionId = null,
  onSendMessage,
  refreshToken = 0,
  onOpenChangeRequest,
  onRefreshingChange,
}: DiffPanelProps) {
  const controller = useDiffPanelController({
    session,
    workingPath,
    repositoryPath,
    sessionId,
    refreshToken,
    ...(onOpenChangeRequest === undefined ? {} : { onOpenChangeRequest }),
  })
  const { workflow, gitActions, commitPaths, showToast } = controller
  useReportDiffRefreshing(controller.displayed.isRefreshing, onRefreshingChange)

  return (
    <div className="relative flex flex-col size-full bg-diff-bg">
      {workingPath ? (
        <DiffPanelHeader
          selection={controller.selection}
          baseRefControl={controller.baseRefControl}
          turns={controller.turns}
          onSelectScope={controller.onSelectScope}
          onSelectTurn={controller.onSelectTurn}
          toolbarControls={controller.toolbarControls}
        />
      ) : null}
      <DiffReviewBody
        diff={controller.bodyDiff}
        onSendMessage={onSendMessage}
        onFileClick={controller.navigateToFile}
        fileNavigation={controller.fileNavigation}
        reviewKeys={controller.reviewKeys}
        extras={controller.bodyExtras}
      />
      <DiffBottomBar
        onRevertAll={gitActions.handleRevertAll}
        onStageAll={gitActions.handleStageAll}
        canRevertAll={gitActions.canRevertAll}
        canStageAll={gitActions.canStageAll}
        isActionRunning={gitActions.isActionRunning}
        quickAction={{
          status: workflow.vcsStatus,
          isBusy: workflow.stackedActions.isRunning,
          publishAvailable: workflow.publishAvailable,
          onRunAction: (action) =>
            requestStackedAction({
              action,
              commitPaths,
              run: workflow.stackedActions.start,
              showToast,
              onNeedsMessage: workflow.setPendingCommitAction,
              onCreateChangeRequest: workflow.openChangeRequest,
            }),
          onPull: () => workflow.stackedActions.start('pull'),
          onOpenChangeRequest: () =>
            openSessionChangeRequest(workflow.vcsStatus, session, onOpenChangeRequest),
          onPublish: () => workflow.setPublishOpen(true),
        }}
      />
      <DiffPanelDialogs
        input={{
          session,
          workingPath,
          publishProjectPath: workflow.publishProjectPath,
          gitStatus: workflow.git.status,
          vcsStatus: workflow.vcsStatus,
          commitPaths,
          pendingCommitAction: workflow.pendingCommitAction,
          changeRequestOpen: workflow.changeRequestOpen,
          publishOpen: workflow.publishOpen,
          setPendingCommitAction: workflow.setPendingCommitAction,
          setChangeRequestOpen: workflow.setChangeRequestOpen,
          setPublishOpen: workflow.setPublishOpen,
          run: workflow.stackedActions.start,
          onCompleted: () => {
            workflow.refreshAfterAction()
            if (workingPath) void controller.displayed.refreshDiff(workingPath)
          },
        }}
      />
    </div>
  )
}
