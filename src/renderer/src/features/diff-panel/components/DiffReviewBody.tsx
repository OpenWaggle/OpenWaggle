import type { GitFileDiff } from '@shared/types/git'
import { useDeferredValue } from 'react'
import { isReportableSendFailure, sendFailureText } from '@/features/chat/lib'
import { WorkspaceTreePanel } from '@/shared/ui/WorkspaceTreePanel'
import { useUIStore } from '@/shell/ui-store'
import { useDiffReviewActions } from '../hooks/useDiffReviewActions'
import {
  type DiffReviewBodyViewControls,
  useDiffReviewBodyModel,
} from '../hooks/useDiffReviewBodyModel'
import { useDiffViewOptions } from '../hooks/useDiffViewOptions'
import type { HiveSourceDiffGroup } from '../hooks/useHiveDiffRollup'
import type { InlineChangeRequestThreadsState } from '../hooks/useInlineChangeRequestThreads'
import type { DiffFileNavigation } from '../hooks/usePreparedDiffFileNavigation'
import type { LocalHunkActionHandlers } from '../lib/hunk-actions'
import type { DiffCardLocalFileHandlers } from './DiffCardHeaderControls'
import { DiffCodeView } from './DiffCodeView'
import { DiffNavigatorHeader } from './DiffNavigatorHeader'
import { FileTree } from './FileTree'
import { HiveSourceGroupsList } from './HiveSourceGroupsList'
import { ReviewBar } from './ReviewBar'

interface DiffReviewBodyDiff {
  readonly files: readonly GitFileDiff[]
  readonly isLoading: boolean
  readonly loadError: string | null
  readonly onRetryLoad: () => void
  readonly contentKey: string
  readonly untrackedNotListed: number
  readonly untrackedUnavailable: boolean
}

export interface DiffReviewBodyExtras {
  readonly viewControls?: DiffReviewBodyViewControls
  readonly localFileActions?: DiffCardLocalFileHandlers | null
  readonly hunkActions?: LocalHunkActionHandlers | null
  readonly remoteThreads?: InlineChangeRequestThreadsState | null
  readonly commentsHeldBack?: boolean
  readonly changeRequestNoun?: 'PR' | 'MR'
  readonly changeRequestUrl?: string | null
  readonly onOpenChangeRequest?: (url: string) => void
  readonly hiveGroups?: readonly HiveSourceDiffGroup[]
  readonly activeHiveGroupId?: string | null
  readonly onSelectHiveGroup?: (groupId: string | null) => void
}

interface DiffReviewBodyProps {
  readonly diff: DiffReviewBodyDiff
  readonly onSendMessage: (content: string) => void | Promise<void>
  readonly onFileClick: (path: string) => void
  readonly fileNavigation?: DiffFileNavigation | null
  readonly reviewKeys: {
    readonly reviewKey: string
    readonly keyForSession: (sessionId: string) => string
  }
  readonly extras?: DiffReviewBodyExtras
}

const EMPTY_DIFF_FILES: readonly GitFileDiff[] = []

function DiffNavigatorSidebar({
  open,
  diff,
  treeFiles,
  model,
  extras,
  onFileClick,
}: {
  readonly open: boolean
  readonly diff: DiffReviewBodyDiff
  readonly treeFiles: readonly GitFileDiff[]
  readonly model: ReturnType<typeof useDiffReviewBodyModel>
  readonly extras?: DiffReviewBodyExtras
  readonly onFileClick: (path: string) => void
}) {
  const hiveGroups = extras?.hiveGroups ?? []
  return (
    <WorkspaceTreePanel side="left" open={open}>
      {diff.files.length > 0 ? (
        <DiffNavigatorHeader
          query={model.filterQuery}
          onQueryChange={model.setFilterQuery}
          viewedCount={model.viewedCount}
          totalCount={diff.files.length}
        />
      ) : null}
      <FileTree
        files={treeFiles}
        untracked={{
          notListed: diff.untrackedNotListed,
          unavailable: diff.untrackedUnavailable,
        }}
        onFileClick={(path) => {
          model.selectFile(path)
          onFileClick(path)
        }}
        viewedStatusOf={model.viewedStatusOf}
        commentCountOf={model.commentCountOf}
        localFileActions={extras?.localFileActions ?? null}
      />
      {hiveGroups.length > 0 && extras?.onSelectHiveGroup ? (
        <HiveSourceGroupsList
          groups={hiveGroups}
          activeGroupId={extras.activeHiveGroupId ?? null}
          onSelectGroup={extras.onSelectHiveGroup}
          {...(extras.onOpenChangeRequest === undefined
            ? {}
            : { onOpenChangeRequest: extras.onOpenChangeRequest })}
        />
      ) : null}
    </WorkspaceTreePanel>
  )
}

function buildReviewBarRemote(
  model: ReturnType<typeof useDiffReviewBodyModel>,
  changeRequestNoun: 'PR' | 'MR',
  changeRequestUrl: string | null,
  onOpenChangeRequest?: (url: string) => void,
) {
  return {
    unresolvedThreadCount: model.openThreadCount,
    onJumpNextUnresolved: model.handleJumpNextUnresolved,
    prDraftCount: model.prDraftCount,
    changeRequestNoun,
    ...(changeRequestUrl && onOpenChangeRequest
      ? { onOpenChangeRequestReview: () => onOpenChangeRequest(changeRequestUrl) }
      : {}),
  }
}

function buildCardControls(
  model: ReturnType<typeof useDiffReviewBodyModel>,
  extras: DiffReviewBodyExtras | undefined,
  fileNavigation: DiffFileNavigation | null,
) {
  return {
    collapsedPaths: model.collapsedPaths,
    onToggleFileCollapse: model.toggleFileCollapse,
    viewed: { statusOf: model.viewedStatusOf, onToggleViewed: model.toggleViewed },
    localFileActions: extras?.localFileActions ?? null,
    hunkActions: extras?.hunkActions ?? null,
    fileNavigation,
    lineScrollTarget: model.lineScrollTarget,
  }
}

/**
 * The diff surface, its left-docked Changed-file navigator (ADR 0028 amendment), and the
 * contextual Review bar.
 */
export function DiffReviewBody({
  diff,
  onSendMessage,
  onFileClick,
  fileNavigation = null,
  reviewKeys,
  extras,
}: DiffReviewBodyProps) {
  const { files, isLoading, loadError, onRetryLoad, contentKey } = diff
  const { viewOptions } = useDiffViewOptions()
  const showToast = useUIStore((state) => state.showToast)
  const workspaceTreeOpen = useUIStore((state) => state.workspaceTreeOpen)

  const review = useDiffReviewActions(
    onSendMessage,
    reviewKeys.reviewKey,
    reviewKeys.keyForSession,
    (error) => {
      if (!isReportableSendFailure(error)) return
      showToast(
        sendFailureText(error, {
          refused: 'Review not sent',
          failed: 'Could not send this review',
        }),
        'error',
      )
    },
  )

  const changeRequestNoun = extras?.changeRequestNoun ?? 'PR'
  const changeRequestUrl = extras?.changeRequestUrl ?? null
  const model = useDiffReviewBodyModel({
    files,
    contentKey,
    ...(extras?.viewControls === undefined ? {} : { viewControls: extras.viewControls }),
    reviewComments: review.comments,
    onSetActiveComment: review.onSetActiveComment,
    onSendMessage,
    showToast,
    remoteThreads: extras?.remoteThreads ?? null,
    changeRequestNoun,
    changeRequestUrl,
  })

  const deferredTreeFiles = useDeferredValue(model.filteredFiles, EMPTY_DIFF_FILES)
  const deferredContentKey = useDeferredValue(contentKey)
  const treeFiles = deferredContentKey === contentKey ? deferredTreeFiles : model.filteredFiles

  return (
    <>
      {extras?.commentsHeldBack ? (
        <p className="border-b border-border px-3 py-1 text-xs text-text-tertiary">
          {changeRequestNoun} comments are hidden until this branch matches its {changeRequestNoun}{' '}
          head with nothing uncommitted.
        </p>
      ) : null}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <DiffNavigatorSidebar
          open={workspaceTreeOpen}
          diff={diff}
          treeFiles={treeFiles}
          model={model}
          {...(extras === undefined ? {} : { extras })}
          onFileClick={onFileClick}
        />
        <DiffCodeView
          files={model.displayedCodeFiles}
          isLoading={isLoading}
          loadError={loadError}
          onRetryLoad={onRetryLoad}
          contentKey={contentKey}
          viewOptions={viewOptions}
          cardControls={buildCardControls(model, extras, fileNavigation)}
          review={{
            comments: review.comments,
            activeCommentLocation: review.activeCommentLocation,
            onSetActiveComment: review.onSetActiveComment,
            onAddSingleComment: (location, content, patch) =>
              void review.onAddSingleComment(location, content, patch),
            onAddToReview: review.onAddToReview,
            onRemoveComment: review.onRemoveComment,
            remote: model.remoteReview,
          }}
        />
      </div>
      <ReviewBar
        commentCount={review.comments.length}
        summary={review.summary}
        onSummaryChange={review.onSetSummary}
        onSubmit={review.onSubmitReview}
        onDiscard={review.onDiscardReview}
        remote={buildReviewBarRemote(
          model,
          changeRequestNoun,
          changeRequestUrl,
          extras?.onOpenChangeRequest,
        )}
      />
    </>
  )
}
