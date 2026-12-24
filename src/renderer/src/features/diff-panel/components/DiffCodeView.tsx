import type { CodeViewItem } from '@pierre/diffs'
import { CodeView, type CodeViewAnnotationArgs, type CodeViewHandle } from '@pierre/diffs/react'
import type { GitFileDiff } from '@shared/types/git'
import { type ReactNode, useCallback, useMemo, useRef } from 'react'
import { useDiffCodeSelection } from '@/features/diff-panel/hooks/useDiffCodeSelection'
import { useDiffCodeViewReady } from '@/features/diff-panel/hooks/useDiffCodeViewReady'
import {
  type DiffFileNavigation,
  usePreparedDiffFileNavigation,
} from '@/features/diff-panel/hooks/usePreparedDiffFileNavigation'
import { useProgressiveCodeViewItems } from '@/features/diff-panel/hooks/useProgressiveCodeViewItems'
import type { ReviewAnnotationMetadata } from '@/features/diff-panel/lib/code-view-items'
import {
  cardHeaderCountsArranger,
  uncountedSidesKey,
} from '@/features/diff-panel/lib/card-header-counts'
import { fileChangeNote } from '@/features/diff-panel/lib/navigator-tree'
import { buildAnnotationsByPath } from '@/features/diff-panel/lib/review-annotations'
import type { ReviewCommentWithSnippet } from '@/features/diff-panel/lib/review-comment-payload'
import type { ReviewCommentLocation } from '@/features/diff-panel/state/review-store'
import { registerPendingPierreSyntaxResources } from '@/shared/lib/syntax/pierre-syntax-runtime'
import { PierreWorkerPool } from '@/shared/ui/PierreWorkerPool'
import { Spinner } from '@/shared/ui/Spinner'
import { DiffLoadError } from './DiffLoadError'
import { FileModeNote, OmittedCardCounts, OmittedCardSuffix } from './FileTreeNotes'
import { InlineComment } from './InlineComment'
import { PendingComment } from './PendingComment'

export type DiffViewLayout = 'unified' | 'split'

export interface DiffViewOptions {
  readonly syntaxTheme: string
  readonly diffView: DiffViewLayout
  readonly wrapLines: boolean
}

/** Review state and callbacks, grouped so the call site stays a focused boundary. */
export interface DiffCodeViewReview {
  readonly comments: readonly ReviewCommentWithSnippet[]
  readonly activeCommentLocation: ReviewCommentLocation | null
  readonly onSetActiveComment: (location: ReviewCommentLocation | null) => void
  /** `patch` is the one on screen for the commented file, which the comment quotes. */
  readonly onAddSingleComment: (
    location: ReviewCommentLocation,
    content: string,
    patch: string,
  ) => void
  readonly onAddToReview: (location: ReviewCommentLocation, content: string, patch: string) => void
  readonly onRemoveComment: (id: string) => void
  /** Draws each annotation in place of the panel's composer and pending comment. */
  readonly renderAnnotation?: (metadata: ReviewAnnotationMetadata) => ReactNode
}

interface DiffCodeViewProps {
  readonly files: readonly GitFileDiff[]
  readonly isLoading: boolean
  /** A failed load, which must never be presented as an empty diff. */
  readonly loadError: string | null
  readonly onRetryLoad: () => void
  readonly viewOptions: DiffViewOptions
  readonly review: DiffCodeViewReview
  readonly fileNavigation?: DiffFileNavigation | null
  /**
   * Which diff this is (scope and tree). While a refresh of the same diff is prepared, the last
   * prepared one stays on screen; another diff never borrows it.
   */
  readonly contentKey?: string
  /** Lines can be selected to comment on them. On by default. */
  readonly lineSelection?: boolean
  /** Each file's card draws its header; off where the caller draws the file's header itself. */
  readonly fileHeaders?: boolean
}

type DiffCodeViewReadinessProps = Readonly<{ children: ReactNode; complete: boolean }>

function DiffCodeViewReadiness(props: DiffCodeViewReadinessProps) {
  const { rootRef, ready } = useDiffCodeViewReady()
  return (
    <div
      ref={rootRef}
      data-diff-code-ready={ready ? 'true' : 'false'}
      data-diff-preparation-complete={props.complete ? 'true' : 'false'}
      className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden"
    >
      {props.children}
      {!ready ? (
        <div className="absolute inset-0 flex items-center justify-center bg-diff-bg">
          <Spinner />
        </div>
      ) : null}
    </div>
  )
}

const CODE_VIEW_LAYOUT = { paddingTop: 10, paddingBottom: 10, gap: 10 } as const

/**
 * Which non-diff state to show, if any.
 *
 * The order matters: a failed load must be checked before emptiness, or every failure - not a
 * repository, an unresolvable base ref, a vanished worktree, a transport error - reads as "no
 * changes", telling the user their work is committed when the tree could not be read at all.
 */
function resolveDiffPlaceholder(input: {
  readonly isLoading: boolean
  readonly loadError: string | null
  readonly fileCount: number
}) {
  if (input.loadError !== null) return 'error'
  if (input.isLoading) return 'loading'
  return input.fileCount === 0 ? 'empty' : 'diff'
}

function resolveCodeViewPlaceholder(
  isLoading: boolean,
  loadError: string | null,
  fileCount: number,
  itemsReady: boolean,
) {
  return resolveDiffPlaceholder({
    isLoading: isLoading || (fileCount > 0 && !itemsReady),
    loadError,
    fileCount,
  })
}

/** Loading, failed, or empty - anything other than an actual diff. */
function DiffPlaceholder({
  kind,
  message,
  onRetryLoad,
}: {
  readonly kind: 'loading' | 'error' | 'empty'
  readonly message: string
  readonly onRetryLoad: () => void
}) {
  if (kind === 'loading') {
    return (
      <div className="flex flex-1 items-center justify-center">
        <Spinner />
      </div>
    )
  }
  if (kind === 'error') return <DiffLoadError message={message} onRetry={onRetryLoad} />
  return (
    <div className="flex flex-1 items-center justify-center text-xs text-text-tertiary">
      No changes to review
    </div>
  )
}

function filePathOfItem(item: CodeViewItem<ReviewAnnotationMetadata>) {
  return item.type === 'diff' ? item.fileDiff.name : item.file.name
}

/**
 * Match the item id exactly. A suffix test resolves `diff:docs/README.md` to `README.md` whenever
 * both exist, moving review comments and their snippets onto a file the reviewer never selected.
 */
function buildPatchByPath(files: readonly GitFileDiff[]) {
  return new Map(files.map((file) => [file.path, file.diff] as const))
}

/**
 * The header of a card without lines: a collapsed file item's note and counts, as its tree row
 * shows them, or a mode-only diff's mode, where a binary card says "Binary".
 */
function useOmittedCardHeader(files: readonly GitFileDiff[]) {
  const fileByPath = useMemo(() => new Map(files.map((file) => [file.path, file])), [files])
  const fileOf = useCallback(
    (item: CodeViewItem<ReviewAnnotationMetadata>) =>
      item.type === 'file' ? fileByPath.get(item.file.name) : undefined,
    [fileByPath],
  )
  return {
    renderHeaderFilenameSuffix: (item: CodeViewItem<ReviewAnnotationMetadata>) => {
      if (item.type === 'diff') {
        const diffFile = fileByPath.get(item.fileDiff.name)
        const note = diffFile === undefined ? null : fileChangeNote(diffFile)
        return note === null ? null : <FileModeNote text={note} />
      }
      const file = fileOf(item)
      return file === undefined ? null : <OmittedCardSuffix file={file} />
    },
    renderHeaderMetadata: (item: CodeViewItem<ReviewAnnotationMetadata>) => {
      const file = fileOf(item)
      return file === undefined ? null : <OmittedCardCounts file={file} />
    },
  }
}

function useDiffAnnotationRenderer(
  review: DiffCodeViewReview,
  patchByPath: ReadonlyMap<string, string>,
) {
  return useCallback(
    (...[annotation, , item]: CodeViewAnnotationArgs<ReviewAnnotationMetadata>) => {
      const metadata = annotation.metadata
      if (metadata === undefined) return null
      if (review.renderAnnotation !== undefined) return review.renderAnnotation(metadata)
      if (metadata.kind === 'pending') {
        const comment = review.comments.find((entry) => entry.id === metadata.commentId)
        if (comment === undefined) return null
        return (
          <PendingComment comment={comment} onRemove={() => review.onRemoveComment(comment.id)} />
        )
      }
      const location = review.activeCommentLocation
      if (location === null || location.filePath !== filePathOfItem(item)) return null
      const patch = patchByPath.get(location.filePath) ?? ''
      return (
        <InlineComment
          startLine={location.line}
          endLine={location.endLine ?? location.line}
          hasPendingReview={review.comments.length > 0}
          onAddSingleComment={(content) => review.onAddSingleComment(location, content, patch)}
          onAddToReview={(content) => review.onAddToReview(location, content, patch)}
          onCancel={() => review.onSetActiveComment(null)}
        />
      )
    },
    [review, patchByPath],
  )
}

export function DiffCodeView({
  files,
  isLoading,
  loadError,
  onRetryLoad,
  viewOptions,
  review,
  fileNavigation = null,
  contentKey = '',
  lineSelection = true,
  fileHeaders = true,
}: DiffCodeViewProps) {
  const viewerRef = useRef<CodeViewHandle<ReviewAnnotationMetadata, undefined>>(null)
  const annotationsByPath = useMemo(
    () => buildAnnotationsByPath(review.comments, review.activeCommentLocation),
    [review.comments, review.activeCommentLocation],
  )
  const {
    items,
    preparedPaths,
    preparationComplete,
    error: preparationError,
    shownFiles,
  } = useProgressiveCodeViewItems(files, annotationsByPath, contentKey)
  // From the files on screen: during a refresh those are older than `files`, and a selection or a
  // comment must name and quote what the reader sees, not the patch still being prepared.
  const patchByPath = useMemo(() => buildPatchByPath(shownFiles), [shownFiles])
  const [selection, handleSelectionChange] = useDiffCodeSelection(
    patchByPath,
    review.onSetActiveComment,
  )
  usePreparedDiffFileNavigation(viewerRef, fileNavigation, preparedPaths)
  const uncountedKey = uncountedSidesKey(shownFiles)

  const options = useMemo(
    () => ({
      theme: viewOptions.syntaxTheme,
      diffStyle: viewOptions.diffView,
      overflow: viewOptions.wrapLines ? ('wrap' as const) : ('scroll' as const),
      stickyHeaders: true,
      enableLineSelection: lineSelection,
      disableFileHeader: !fileHeaders,
      layout: CODE_VIEW_LAYOUT,
      onPostRender: cardHeaderCountsArranger(uncountedKey),
    }),
    [
      viewOptions.syntaxTheme,
      viewOptions.diffView,
      viewOptions.wrapLines,
      uncountedKey,
      lineSelection,
      fileHeaders,
    ],
  )
  const renderAnnotation = useDiffAnnotationRenderer(review, patchByPath)
  const omittedCardHeader = useOmittedCardHeader(shownFiles)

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
          {...omittedCardHeader}
        />
      </PierreWorkerPool>
    </DiffCodeViewReadiness>
  )
}
