import { CodeView, type CodeViewAnnotationArgs, type CodeViewHandle } from '@pierre/diffs/react'
import type { ChangeRequestReviewThread } from '@shared/types/change-request-conversation'
import type { ChangeRequestReviewDraftComment } from '@shared/types/change-request-review-draft'
import type { GitFileDiff } from '@shared/types/git'
import { type ReactNode, type RefObject, useCallback, useEffect, useMemo, useRef } from 'react'
import { useDiffCodeSelection } from '@/features/diff-panel/hooks/useDiffCodeSelection'
import type { ThreadActionResult } from '@/features/diff-panel/hooks/useInlineChangeRequestThreads'
import {
  type DiffFileNavigation,
  usePreparedDiffFileNavigation,
} from '@/features/diff-panel/hooks/usePreparedDiffFileNavigation'
import { useForwardedHunkActions } from '@/features/diff-panel/hooks/useForwardedHunkActions'
import { useProgressiveCodeViewItems } from '@/features/diff-panel/hooks/useProgressiveCodeViewItems'
import { uncountedSidesKey } from '@/features/diff-panel/lib/card-header-counts'
import {
  codeViewItemId,
  type ReviewAnnotationMetadata,
} from '@/features/diff-panel/lib/code-view-items'
import {
  diffCardPostRenderer,
  type LocalHunkActionHandlers,
} from '@/features/diff-panel/lib/hunk-actions-post-render'
import { buildAnnotationsByPath } from '@/features/diff-panel/lib/review-annotations'
import type { ReviewCommentWithSnippet } from '@/features/diff-panel/lib/review-comment-payload'
import type { ReviewCommentLocation } from '@/features/diff-panel/state/review-store'
import { registerPendingPierreSyntaxResources } from '@/shared/lib/syntax/pierre-syntax-runtime'
import { PierreWorkerPool } from '@/shared/ui/PierreWorkerPool'
import { renderDiffAnnotation } from './diff-annotation-renderer'
import {
  DiffCodeViewReadiness,
  DiffPlaceholder,
  resolveCodeViewPlaceholder,
  useDiffCardHeaderSlots,
} from './diff-code-view-chrome'
import type { DiffCardLocalFileHandlers, DiffCardViewedHandlers } from './DiffCardHeaderControls'

export type DiffViewLayout = 'unified' | 'split'

export interface DiffViewOptions {
  readonly syntaxTheme: string
  readonly diffView: DiffViewLayout
  readonly wrapLines: boolean
}

export interface DiffLineScrollTarget {
  readonly filePath: string
  readonly lineNumber: number
  readonly requestId: number
}

/** Remote PR/MR inline review threads and Host drafts shown inside the diff surface. */
export interface DiffCodeViewRemoteReview {
  readonly threads: readonly ChangeRequestReviewThread[]
  readonly draftComments?: readonly ChangeRequestReviewDraftComment[]
  readonly changeRequestNoun?: 'PR' | 'MR'
  readonly canReply?: boolean
  readonly canResolve?: boolean
  readonly onReplyToThread?: (threadId: string, body: string) => Promise<ThreadActionResult>
  readonly onToggleResolveThread?: (
    threadId: string,
    resolved: boolean,
  ) => Promise<ThreadActionResult>
  readonly onAskAgentThread?: (thread: ChangeRequestReviewThread) => void
  readonly onAddToChangeRequest?: (
    location: ReviewCommentLocation,
    content: string,
  ) => void | Promise<void>
  readonly onDeleteDraftComment?: (commentId: string) => void | Promise<void>
}

/** Review state and callbacks, grouped so the call site stays a focused boundary. */
export interface DiffCodeViewReview {
  readonly comments: readonly ReviewCommentWithSnippet[]
  readonly activeCommentLocation: ReviewCommentLocation | null
  readonly onSetActiveComment: (location: ReviewCommentLocation | null) => void
  readonly onAddSingleComment: (
    location: ReviewCommentLocation,
    content: string,
    patch: string,
  ) => void
  readonly onAddToReview: (location: ReviewCommentLocation, content: string, patch: string) => void
  readonly onRemoveComment: (id: string) => void
  readonly renderAnnotation?: (metadata: ReviewAnnotationMetadata) => ReactNode
  readonly remote?: DiffCodeViewRemoteReview | null
}

/** Optional file-card chrome controls (collapse, viewed, local stage/revert, host link). */
export interface DiffCodeViewCardControls {
  readonly collapsedPaths?: ReadonlySet<string>
  readonly onToggleFileCollapse?: (filePath: string) => void
  readonly viewed?: DiffCardViewedHandlers | null
  readonly localFileActions?: DiffCardLocalFileHandlers | null
  readonly hunkActions?: LocalHunkActionHandlers | null
  readonly onOpenFileOnHost?: ((filePath: string) => void) | null
  readonly hostSiteName?: string
  readonly fileNavigation?: DiffFileNavigation | null
  readonly lineScrollTarget?: DiffLineScrollTarget | null
}

interface DiffCodeViewProps {
  readonly files: readonly GitFileDiff[]
  readonly isLoading: boolean
  readonly loadError: string | null
  readonly onRetryLoad: () => void
  readonly viewOptions: DiffViewOptions
  readonly review: DiffCodeViewReview
  readonly cardControls?: DiffCodeViewCardControls
  readonly fileNavigation?: DiffFileNavigation | null
  readonly contentKey?: string
  readonly lineSelection?: boolean
  readonly fileHeaders?: boolean
}

const CODE_VIEW_LAYOUT = { paddingTop: 10, paddingBottom: 10, gap: 10 } as const

function hunkActionsVisualKey(
  shownFiles: readonly GitFileDiff[],
  hunkActions: LocalHunkActionHandlers | null | undefined,
) {
  if (!hunkActions) return ''
  const disabled = hunkActions.disabledReason ?? ''
  const perFile = shownFiles
    .map(
      (file) =>
        `${file.path}:${hunkActions.canStageFile(file.path) ? '1' : '0'}${hunkActions.canUnstageFile(file.path) ? '1' : '0'}${hunkActions.canRevertFile(file.path) ? '1' : '0'}`,
    )
    .join('|')
  return `${disabled}#${perFile}`
}

function useDiffCodeViewOptions(
  viewOptions: DiffViewOptions,
  shownFiles: readonly GitFileDiff[],
  cardControls: DiffCodeViewCardControls | undefined,
  lineSelection: boolean,
  fileHeaders: boolean,
) {
  const uncountedKey = uncountedSidesKey(shownFiles)
  const hunkActions = cardControls?.hunkActions ?? null
  const forwardedHunkActions = useForwardedHunkActions(hunkActions)
  const hunkKey = hunkActionsVisualKey(shownFiles, hunkActions)
  const { syntaxTheme, diffView, wrapLines } = viewOptions

  return useMemo(
    () => ({
      theme: syntaxTheme,
      diffStyle: diffView,
      overflow: wrapLines ? ('wrap' as const) : ('scroll' as const),
      stickyHeaders: true,
      enableLineSelection: lineSelection,
      disableFileHeader: !fileHeaders,
      layout: CODE_VIEW_LAYOUT,
      // `hunkKey` is in the dependencies on purpose: it is what the cards' action buttons show, and
      // a new options object is what makes Pierre draw them again.
      onPostRender: diffCardPostRenderer(uncountedKey, forwardedHunkActions),
    }),
    [
      syntaxTheme,
      diffView,
      wrapLines,
      uncountedKey,
      forwardedHunkActions,
      hunkKey,
      lineSelection,
      fileHeaders,
    ],
  )
}

function useScrollToDiffLine(
  viewerRef: RefObject<CodeViewHandle<ReviewAnnotationMetadata, undefined> | null>,
  target: DiffLineScrollTarget | null,
  preparedPaths: ReadonlySet<string>,
) {
  useEffect(() => {
    if (target === null || !preparedPaths.has(target.filePath)) return
    viewerRef.current?.scrollTo({
      type: 'line',
      id: codeViewItemId(target.filePath),
      lineNumber: target.lineNumber,
    })
  }, [viewerRef, target, preparedPaths])
}

export function DiffCodeView({
  files,
  isLoading,
  loadError,
  onRetryLoad,
  viewOptions,
  review,
  cardControls,
  fileNavigation = null,
  contentKey = '',
  lineSelection = true,
  fileHeaders = true,
}: DiffCodeViewProps) {
  const viewerRef = useRef<CodeViewHandle<ReviewAnnotationMetadata, undefined>>(null)
  const remote = review.remote
  const annotationsByPath = useMemo(
    () =>
      buildAnnotationsByPath(
        review.comments,
        review.activeCommentLocation,
        remote?.threads,
        remote?.draftComments,
      ),
    [review.comments, review.activeCommentLocation, remote],
  )
  const {
    items,
    preparedPaths,
    preparationComplete,
    error: preparationError,
    shownFiles,
  } = useProgressiveCodeViewItems(
    files,
    annotationsByPath,
    contentKey,
    cardControls?.collapsedPaths,
  )
  const patchByPath = useMemo(
    () => new Map(shownFiles.map((file) => [file.path, file.diff] as const)),
    [shownFiles],
  )
  const [selection, handleSelectionChange] = useDiffCodeSelection(
    patchByPath,
    review.onSetActiveComment,
  )
  const uncountedNavigation = fileNavigation ?? cardControls?.fileNavigation ?? null
  usePreparedDiffFileNavigation(viewerRef, uncountedNavigation, preparedPaths)
  useScrollToDiffLine(viewerRef, cardControls?.lineScrollTarget ?? null, preparedPaths)

  const options = useDiffCodeViewOptions(
    viewOptions,
    shownFiles,
    cardControls,
    lineSelection,
    fileHeaders,
  )
  const renderAnnotation = useCallback(
    (...[annotation, , item]: CodeViewAnnotationArgs<ReviewAnnotationMetadata>) =>
      annotation.metadata === undefined
        ? null
        : renderDiffAnnotation(annotation.metadata, item, review, patchByPath),
    [review, patchByPath],
  )
  const headerSlots = useDiffCardHeaderSlots(shownFiles, cardControls)
  const effectiveLoadError = loadError ?? preparationError
  const placeholder = resolveCodeViewPlaceholder(
    isLoading,
    effectiveLoadError,
    files.length,
    items !== null,
  )
  if (placeholder !== 'diff') {
    return (
      <DiffPlaceholder
        kind={placeholder}
        message={effectiveLoadError ?? ''}
        onRetryLoad={onRetryLoad}
      />
    )
  }

  registerPendingPierreSyntaxResources()
  return (
    <DiffCodeViewReadiness complete={preparationComplete}>
      <PierreWorkerPool theme={viewOptions.syntaxTheme}>
        <CodeView<ReviewAnnotationMetadata>
          ref={viewerRef}
          className="diff-chrome diff-scroll min-h-0 min-w-0 flex-1 overflow-auto"
          items={items ?? []}
          options={options}
          selectedLines={selection}
          onSelectedLinesChange={handleSelectionChange}
          renderAnnotation={renderAnnotation}
          {...headerSlots}
        />
      </PierreWorkerPool>
    </DiffCodeViewReadiness>
  )
}
