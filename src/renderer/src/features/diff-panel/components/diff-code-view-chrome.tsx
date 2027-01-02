import type { CodeViewItem } from '@pierre/diffs'
import type { GitFileDiff } from '@shared/types/git'
import { type ReactNode, useMemo } from 'react'
import { useDiffCodeViewReady } from '@/features/diff-panel/hooks/useDiffCodeViewReady'
import type { ReviewAnnotationMetadata } from '@/features/diff-panel/lib/code-view-items'
import { fileChangeNote } from '@/features/diff-panel/lib/navigator-tree'
import { Spinner } from '@/shared/ui/Spinner'
import { DiffCardCollapseChevron, DiffCardMetadataControls } from './DiffCardHeaderControls'
import type { DiffCodeViewCardControls } from './DiffCodeView'
import { DiffLoadError } from './DiffLoadError'
import { FileModeNote, OmittedCardCounts, OmittedCardSuffix } from './FileTreeNotes'

export function DiffCodeViewReadiness(props: Readonly<{ children: ReactNode; complete: boolean }>) {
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

export function resolveCodeViewPlaceholder(
  isLoading: boolean,
  loadError: string | null,
  fileCount: number,
  itemsReady: boolean,
) {
  if (loadError !== null) return 'error' as const
  if (isLoading || (fileCount > 0 && !itemsReady)) return 'loading' as const
  return fileCount === 0 ? ('empty' as const) : ('diff' as const)
}

export function DiffPlaceholder({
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

export function useDiffCardHeaderSlots(
  files: readonly GitFileDiff[],
  cardControls?: DiffCodeViewCardControls,
) {
  const fileByPath = useMemo(() => new Map(files.map((file) => [file.path, file])), [files])
  const onToggleCollapse = cardControls?.onToggleFileCollapse
  const collapsedPaths = cardControls?.collapsedPaths

  return {
    ...(onToggleCollapse === undefined
      ? {}
      : {
          renderHeaderPrefix: (item: CodeViewItem<ReviewAnnotationMetadata>) =>
            item.type === 'diff' ? (
              <DiffCardCollapseChevron
                filePath={item.fileDiff.name}
                collapsed={collapsedPaths?.has(item.fileDiff.name) === true}
                onToggle={onToggleCollapse}
              />
            ) : null,
        }),
    renderHeaderFilenameSuffix: (item: CodeViewItem<ReviewAnnotationMetadata>) => {
      if (item.type === 'diff') {
        const diffFile = fileByPath.get(item.fileDiff.name)
        const note = diffFile === undefined ? null : fileChangeNote(diffFile)
        return note === null ? null : <FileModeNote text={note} />
      }
      const file = fileByPath.get(item.file.name)
      return file === undefined ? null : <OmittedCardSuffix file={file} />
    },
    renderHeaderMetadata: (item: CodeViewItem<ReviewAnnotationMetadata>) => {
      if (item.type === 'file') {
        const file = fileByPath.get(item.file.name)
        return file === undefined ? null : <OmittedCardCounts file={file} />
      }
      if (
        !cardControls?.viewed &&
        !cardControls?.localFileActions &&
        !cardControls?.onOpenFileOnHost
      ) {
        return null
      }
      return (
        <DiffCardMetadataControls
          filePath={item.fileDiff.name}
          {...(cardControls.viewed === undefined ? {} : { viewed: cardControls.viewed })}
          {...(cardControls.localFileActions === undefined
            ? {}
            : { localActions: cardControls.localFileActions })}
          {...(cardControls.onOpenFileOnHost === undefined
            ? {}
            : { onOpenOnHost: cardControls.onOpenFileOnHost })}
          {...(cardControls.hostSiteName === undefined
            ? {}
            : { hostSiteName: cardControls.hostSiteName })}
        />
      )
    },
  }
}
