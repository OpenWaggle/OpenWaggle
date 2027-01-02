import type {
  ChangeRequestDiffFile,
  ChangeRequestFilePatch,
} from '@shared/types/change-request-hosted'
import { type KeyboardEvent, useEffect, useRef } from 'react'
import { FileTree } from '@/features/diff-panel/components'
import { Button } from '@/shared/ui/Button'
import { Spinner } from '@/shared/ui/Spinner'
import { TextInput } from '@/shared/ui/TextInput'
import { filterFiles, toGitFileDiff } from './change-request-code-files'
import { CodeTreeSkeleton } from './ChangeRequestCodeStates'
import type { CodeReadState } from './use-pinned-code-reads'

interface CodeTreeProps {
  readonly files: readonly ChangeRequestDiffFile[]
  readonly patches: ReadonlyMap<string, ChangeRequestFilePatch>
  readonly filter: string
  readonly onFilterChange: (filter: string) => void
  readonly onOpenFile: (path: string) => void
  readonly pages: CodeTreePages
  readonly filterId: string
  readonly review?: {
    readonly viewedCount: number | null
    readonly viewedStatusOf: (path: string) => 'unviewed' | 'viewed' | 'changed'
    readonly commentCountOf: (path: string) => number
  }
}

export interface CodeTreePages {
  /** The first page while nothing is listed, or the next page the person asked for. */
  readonly state: CodeReadState
  readonly hasMore: boolean
  /** The list stops short of the request's files with no page to ask for: why, and the way out. */
  readonly cutShort: CodeListCutShort | null
  readonly onLoadMore: () => void
  readonly onRetry: () => void
}

export interface CodeListCutShort {
  readonly text: string
  /** "See all files on GitHub". */
  readonly seeAll: string
  readonly onSeeAll: () => void
}

/** The tree row a keyboard lands on: the one the tree would focus, or its first. */
function focusTreeRow(tree: HTMLElement | null) {
  const row =
    tree?.querySelector<HTMLElement>('[role="treeitem"][tabindex="0"]') ??
    tree?.querySelector<HTMLElement>('[role="treeitem"]')
  row?.focus()
}

function matchText(shown: number, filter: string) {
  if (filter.trim().length === 0) return ''
  if (shown === 0) return `No files match “${filter.trim()}”.`
  return shown === 1 ? '1 file matches.' : `${String(shown)} files match.`
}

/** Load more files at the end of the list, its read, or why the read failed. */
function MoreFiles({ pages, listed }: { readonly pages: CodeTreePages; readonly listed: boolean }) {
  const pageState = pages.state
  if (!listed) return null
  if (pageState.kind === 'failed') {
    return (
      <div role="alert" className="space-y-1.5 border-t border-border px-2 py-2">
        <p className="text-xs text-text-secondary">Could not read more files.</p>
        <Button variant="secondary" onClick={pages.onRetry}>
          Try again
        </Button>
      </div>
    )
  }
  const cutShort = pages.cutShort
  if (!pages.hasMore && cutShort !== null) {
    return (
      <div role="note" className="space-y-1.5 border-t border-border px-2 py-2">
        <p className="text-xs text-text-secondary">{cutShort.text}</p>
        <Button variant="secondary" onClick={cutShort.onSeeAll}>
          {cutShort.seeAll}
        </Button>
      </div>
    )
  }
  if (!pages.hasMore) return null
  const loading = pageState.kind === 'loading'
  return (
    <div className="border-t border-border p-2">
      <Button
        variant="secondary"
        fullWidth
        align="center"
        aria-disabled={loading}
        leftIcon={loading ? <Spinner size="sm" /> : undefined}
        onClick={loading ? undefined : pages.onLoadMore}
      >
        {loading ? 'Reading more files…' : 'Load more files'}
      </Button>
    </div>
  )
}

const PERCENT_SCALE = 100

function computeViewedProgress(
  files: readonly ChangeRequestDiffFile[],
  viewedCount: number | null,
  viewedStatusOf?: (path: string) => 'unviewed' | 'viewed' | 'changed',
) {
  if (viewedCount === null || files.length === 0) return { visibleViewedCount: null, pct: 0 }
  const visibleViewedCount =
    viewedStatusOf !== undefined
      ? files.filter((file) => viewedStatusOf(file.path) === 'viewed').length
      : Math.min(viewedCount, files.length)
  const pct = Math.min(
    PERCENT_SCALE,
    Math.round((visibleViewedCount / files.length) * PERCENT_SCALE),
  )
  return { visibleViewedCount, pct }
}

/** The changed files as the Changes panel's tree, with a filter and the next page at its end. */
export function ChangeRequestCodeTree(props: CodeTreeProps) {
  const { files, patches, filter, pages, review } = props
  const viewedCount = review?.viewedCount ?? null
  const viewedStatusOf = review?.viewedStatusOf
  const commentCountOf = review?.commentCountOf
  const pageState = pages.state
  const hasMore = pages.hasMore
  const treeRef = useRef<HTMLDivElement>(null)
  // The last page took the Load more button away; the keyboard goes on in the tree.
  const focusAfterPage = useRef(false)
  useEffect(() => {
    if (!focusAfterPage.current || hasMore || pageState.kind !== 'idle') return
    focusAfterPage.current = false
    focusTreeRow(treeRef.current)
  }, [hasMore, pageState.kind])

  const shown = filterFiles(files, filter)
  const treeFiles = shown.map((file) => toGitFileDiff(file, patches.get(file.path) ?? null))
  const listed = files.length > 0
  const { visibleViewedCount, pct } = computeViewedProgress(files, viewedCount, viewedStatusOf)
  const onFilterKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'Enter') {
      event.preventDefault()
      focusTreeRow(treeRef.current)
    }
    if (event.key === 'Escape' && filter.length > 0) {
      event.stopPropagation()
      props.onFilterChange('')
    }
  }
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="shrink-0 border-b border-border p-2">
        <TextInput
          id={props.filterId}
          inputSize="sm"
          value={filter}
          placeholder="Filter files"
          aria-label="Filter files"
          spellCheck={false}
          onChange={(event) => props.onFilterChange(event.target.value)}
          onKeyDown={onFilterKeyDown}
        />
        {visibleViewedCount !== null && files.length > 0 ? (
          <div className="mt-1.5 flex items-center gap-2">
            <div
              aria-hidden="true"
              className="h-1 flex-1 overflow-hidden rounded-full bg-bg-tertiary"
            >
              <div
                className="h-full rounded-full bg-accent-fill transition-[width]"
                style={{ width: `${String(pct)}%` }}
              />
            </div>
            <span className="shrink-0 text-xs tabular-nums text-text-tertiary">
              {visibleViewedCount}/{files.length} viewed
            </span>
          </div>
        ) : null}
        <p aria-live="polite" className="pt-1.5 text-xs text-text-tertiary empty:pt-0">
          {listed ? matchText(shown.length, filter) : ''}
        </p>
      </div>
      {!listed && pageState.kind === 'loading' ? <CodeTreeSkeleton /> : null}
      <div ref={treeRef} className="flex min-h-0 flex-1 flex-col">
        {shown.length > 0 ? (
          <FileTree
            files={treeFiles}
            onFileClick={props.onOpenFile}
            {...(viewedStatusOf === undefined ? {} : { viewedStatusOf })}
            {...(commentCountOf === undefined ? {} : { commentCountOf })}
          />
        ) : null}
      </div>
      <MoreFiles
        listed={listed}
        pages={{
          ...pages,
          onLoadMore: () => {
            focusAfterPage.current = true
            pages.onLoadMore()
          },
        }}
      />
    </div>
  )
}
