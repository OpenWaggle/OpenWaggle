import type { GitFileDiff } from '@shared/types/git'
import { useDeferredValue } from 'react'
import { isReportableSendFailure, sendFailureText } from '@/features/chat/lib'
import { WorkspaceTreePanel } from '@/shared/ui/WorkspaceTreePanel'
import { useUIStore } from '@/shell/ui-store'
import { useDiffReviewActions } from '../hooks/useDiffReviewActions'
import { useDiffViewOptions } from '../hooks/useDiffViewOptions'
import type { DiffFileNavigation } from '../hooks/usePreparedDiffFileNavigation'
import { DiffCodeView } from './DiffCodeView'
import { FileTree } from './FileTree'
import { ReviewBar } from './ReviewBar'

/** The diff on screen and its load state. */
interface DiffReviewBodyDiff {
  readonly files: readonly GitFileDiff[]
  readonly isLoading: boolean
  /** A failed diff load, surfaced instead of an empty diff. */
  readonly loadError: string | null
  readonly onRetryLoad: () => void
  /** Which diff this is (scope and tree), so a refresh keeps it on screen while it is prepared. */
  readonly contentKey: string
  /** Untracked files counted but not listed, for the navigator to say so. */
  readonly untrackedNotListed: number
  /** The untracked files could not be listed, for the navigator to say so. */
  readonly untrackedUnavailable: boolean
}

interface DiffReviewBodyProps {
  readonly diff: DiffReviewBodyDiff
  readonly onSendMessage: (content: string) => void | Promise<void>
  readonly onFileClick: (path: string) => void
  readonly fileNavigation?: DiffFileNavigation | null
  /** Isolates pending comments to the tree and scope they were written against. */
  /** The key this panel's review lives under, with the draft key it would use before a session exists. */
  /**
   * This panel's review key, with a way to build the key for a session that does not exist yet: a review
   * submitted before any session exists has to follow the session created to carry it.
   */
  readonly reviewKeys: {
    readonly reviewKey: string
    readonly keyForSession: (sessionId: string) => string
  }
}

const EMPTY_DIFF_FILES: readonly GitFileDiff[] = []

/**
 * The diff surface, its Changed-file navigator, and the Review bar.
 *
 * Owns the review concern rather than receiving it: the state is store-backed, so
 * subscribing here keeps DiffPanel free of review wiring and avoids drilling a
 * callback per action through it.
 */
export function DiffReviewBody({
  diff,
  onSendMessage,
  onFileClick,
  fileNavigation = null,
  reviewKeys,
}: DiffReviewBodyProps) {
  const { files, isLoading, loadError, onRetryLoad, contentKey } = diff
  const { viewOptions } = useDiffViewOptions()
  const showToast = useUIStore((state) => state.showToast)
  const workspaceTreeOpen = useUIStore((state) => state.workspaceTreeOpen)
  // A large expanded navigator can contain hundreds of rows. Let the loading/highlight surface
  // commit first, then fill the secondary navigator without extending time-to-feedback.
  const deferredTreeFiles = useDeferredValue(files, EMPTY_DIFF_FILES)
  /*
   * Only within one diff: across a switch to another Session, tree or scope the deferred rows are
   * the other diff's, and for 2 or 3 frames the navigator listed them beside the new cards (QA
   * round 16). The navigator is virtualized, so listing the new diff at once costs a tree build.
   */
  const deferredContentKey = useDeferredValue(contentKey)
  const treeFiles = deferredContentKey === contentKey ? deferredTreeFiles : files
  const review = useDiffReviewActions(
    onSendMessage,
    reviewKeys.reviewKey,
    reviewKeys.keyForSession,
    (error) => {
      /*
       * A restored review that lands out of view is no better than a lost one if nothing says why - but a
       * cancellation is the user's own Stop, and reporting that as a failure would be noise about something
       * they asked for. The review comes back either way.
       */
      if (isReportableSendFailure(error)) {
        showToast(
          sendFailureText(error, {
            refused: 'Review not sent',
            failed: 'Could not send this review',
          }),
          'error',
        )
      }
    },
  )

  return (
    <>
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <DiffCodeView
          files={files}
          isLoading={isLoading}
          loadError={loadError}
          onRetryLoad={onRetryLoad}
          fileNavigation={fileNavigation}
          contentKey={contentKey}
          viewOptions={viewOptions}
          review={{
            comments: review.comments,
            activeCommentLocation: review.activeCommentLocation,
            onSetActiveComment: review.onSetActiveComment,
            // A failed send keeps the comment and reports itself; nothing awaits it.
            onAddSingleComment: (location, content, patch) =>
              void review.onAddSingleComment(location, content, patch),
            onAddToReview: review.onAddToReview,
            onRemoveComment: review.onRemoveComment,
          }}
        />
        <WorkspaceTreePanel open={workspaceTreeOpen}>
          <FileTree
            files={treeFiles}
            untracked={{
              notListed: diff.untrackedNotListed,
              unavailable: diff.untrackedUnavailable,
            }}
            onFileClick={onFileClick}
          />
        </WorkspaceTreePanel>
      </div>
      <ReviewBar
        commentCount={review.comments.length}
        summary={review.summary}
        onSummaryChange={review.onSetSummary}
        onSubmit={review.onSubmitReview}
        onDiscard={review.onDiscardReview}
      />
    </>
  )
}
