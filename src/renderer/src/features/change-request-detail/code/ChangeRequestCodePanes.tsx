import type { ChangeRequestFailure } from '@shared/types/change-request-driver'
import type { KeyboardEvent } from 'react'
import {
  type DiffCodeViewRemoteReview,
  isTestFilePath,
  isWhitespaceOnlyDiff,
} from '@/features/diff-panel/components'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import { ChangeRequestCodeFile } from './ChangeRequestCodeFile'
import { CodeNote, CodePatchSkeleton, CodeReadFailure } from './ChangeRequestCodeStates'
import { type CodeListCutShort, ChangeRequestCodeTree } from './ChangeRequestCodeTree'
import type { CodeTabWords } from './code-tab-words'
import type { usePinnedCodeReads } from './use-pinned-code-reads'

/** Element ids the tab moves focus to, and the tree's for the Files toggle. */
export interface CodeTabIds {
  readonly tree: string
  readonly heading: string
  readonly filter: string
}

export interface CodePaneView {
  /** The tree in place of the file, on a narrow tab. */
  readonly treeOpen: boolean
  readonly filter: string
  readonly ids: CodeTabIds
  readonly hideTests?: boolean
  readonly hideWhitespace?: boolean
  readonly singleFileMode?: boolean
  readonly collapsedPaths?: ReadonlySet<string>
  readonly viewedCount?: number | null
  readonly viewedStatusOf?: (path: string) => 'unviewed' | 'viewed' | 'changed'
  readonly commentCountOf?: (path: string) => number
}

export interface CodePaneActions {
  readonly onFilterChange: (filter: string) => void
  readonly onOpenFile: (path: string) => void
  readonly onCloseTree: () => void
  readonly onLoadNewCommits: () => void
  readonly onOpenRequest: () => void
  readonly onOpenFileOnHost: (path: string) => void
  readonly onToggleFileCollapse?: (path: string) => void
}

interface CodePanesProps {
  readonly reads: ReturnType<typeof usePinnedCodeReads>
  /** The list stops short of the request's files (`ChangeRequestCodeTab`). */
  readonly cutShort: CodeListCutShort | null
  readonly words: CodeTabWords
  readonly view: CodePaneView
  readonly actions: CodePaneActions
  readonly remoteReview?: DiffCodeViewRemoteReview | null
}

/** The host cannot list the request's files, or not here. */
export function CodeUnavailable({
  words,
  onOpenRequest,
}: {
  readonly words: CodeTabWords
  readonly onOpenRequest: () => void
}) {
  return (
    <CodeNote
      actions={
        <Button variant="secondary" onClick={onOpenRequest}>
          Open on {words.site}
        </Button>
      }
    >
      OpenWaggle cannot show the code of a {words.noun} on {words.site} yet.
    </CodeNote>
  )
}

type PaneStateProps = Pick<CodePanesProps, 'reads' | 'words' | 'actions'>

function FilesFailure(props: PaneStateProps & { readonly failure: ChangeRequestFailure }) {
  const { failure, words } = props
  if (failure.code === 'unsupported') {
    return <CodeUnavailable words={words} onOpenRequest={props.actions.onOpenRequest} />
  }
  return (
    <CodeReadFailure
      failure={failure}
      what={`the files of this ${words.noun}`}
      words={words}
      onRetry={props.reads.retryFiles}
      onOpenOnHost={props.actions.onOpenRequest}
    />
  )
}

/** The file pane before the first file is listed: its header's place and the patch's. */
function FilePaneWaiting(props: PaneStateProps) {
  const { words } = props
  if (props.reads.pageState.kind === 'needs-new-commits') {
    return (
      <CodeNote
        actions={
          <Button variant="secondary" onClick={props.actions.onLoadNewCommits}>
            Load new commits
          </Button>
        }
      >
        The files of this {words.noun} were not read before its new commits arrived.
      </CodeNote>
    )
  }
  return (
    <>
      <div
        aria-hidden="true"
        className="flex h-9 shrink-0 items-center border-b border-border px-3"
      >
        <div className="h-2.5 w-1/3 animate-pulse rounded bg-bg-secondary motion-reduce:animate-none" />
      </div>
      <CodePatchSkeleton label={`Reading the files of this ${words.noun}`} />
    </>
  )
}

/**
 * The file tree beside one file's changes. From a 42 rem wide tab both show; narrower, the file
 * shows and the Files toggle puts the tree in its place.
 */
function filterVisibleCodeFiles(
  files: ReturnType<typeof usePinnedCodeReads>['files'],
  patches: ReturnType<typeof usePinnedCodeReads>['patches'],
  hideTests: boolean,
  hideWhitespace: boolean,
) {
  return files.filter((file) => {
    if (hideTests && isTestFilePath(file.path)) return false
    if (!hideWhitespace) return true
    const patch = patches.get(file.path)
    return !patch || !isWhitespaceOnlyDiff(patch.patch)
  })
}

function treeReviewProp(view: CodePaneView) {
  if (!view.viewedStatusOf || !view.commentCountOf) return {}
  return {
    review: {
      viewedCount: view.viewedCount ?? null,
      viewedStatusOf: view.viewedStatusOf,
      commentCountOf: view.commentCountOf,
    },
  }
}

function fileDisplayProp(
  selectedPath: string,
  view: CodePaneView,
  actions: CodePaneActions,
  remoteReview: DiffCodeViewRemoteReview | null,
) {
  return {
    headingId: view.ids.heading,
    collapsed: view.collapsedPaths?.has(selectedPath) === true,
    ...(actions.onToggleFileCollapse
      ? { onToggleCollapse: () => actions.onToggleFileCollapse?.(selectedPath) }
      : {}),
    remoteReview,
  }
}

export function ChangeRequestCodePanes(props: CodePanesProps) {
  const { reads, words, actions, remoteReview = null } = props
  const { treeOpen, ids, hideTests = false, hideWhitespace = false } = props.view
  const { selected, pageState } = reads
  if (!reads.firstPageRead && pageState.kind === 'failed') {
    return (
      <FilesFailure reads={reads} words={words} actions={actions} failure={pageState.failure} />
    )
  }
  if (reads.firstPageRead && reads.files.length === 0 && !reads.hasMore) {
    return <CodeNote>This {words.noun} changes no files.</CodeNote>
  }
  const visibleFiles = filterVisibleCodeFiles(reads.files, reads.patches, hideTests, hideWhitespace)
  const onTreeKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Escape' || !treeOpen) return
    event.stopPropagation()
    actions.onCloseTree()
  }
  return (
    <>
      <div
        id={ids.tree}
        role="group"
        aria-label="Files"
        onKeyDown={onTreeKeyDown}
        className={cn(
          'min-h-0 min-w-0 flex-col',
          treeOpen ? 'flex flex-1' : 'hidden',
          '@2xl/code:flex @2xl/code:w-60 @2xl/code:flex-none @2xl/code:border-r @2xl/code:border-border',
        )}
      >
        <ChangeRequestCodeTree
          files={visibleFiles}
          patches={reads.patches}
          filter={props.view.filter}
          onFilterChange={actions.onFilterChange}
          onOpenFile={actions.onOpenFile}
          pages={{
            state: pageState,
            hasMore: reads.hasMore,
            cutShort: props.cutShort,
            onLoadMore: reads.loadMore,
            onRetry: reads.retryFiles,
          }}
          filterId={ids.filter}
          {...treeReviewProp(props.view)}
        />
      </div>
      <div
        className={cn(
          'min-h-0 min-w-0 flex-1 flex-col',
          treeOpen ? 'hidden' : 'flex',
          '@2xl/code:flex',
        )}
      >
        {selected === null ? (
          <FilePaneWaiting reads={reads} words={words} actions={actions} />
        ) : (
          <ChangeRequestCodeFile
            file={selected}
            patch={reads.patch}
            words={words}
            display={fileDisplayProp(selected.path, props.view, actions, remoteReview)}
            onRetry={reads.retryPatch}
            onLoadNewCommits={actions.onLoadNewCommits}
            onOpenOnHost={() => actions.onOpenFileOnHost(selected.path)}
          />
        )}
      </div>
    </>
  )
}
