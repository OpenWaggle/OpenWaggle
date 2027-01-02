import type { ItemInstance } from '@headless-tree/core'
import { uncheckedFields } from '@shared/utils/object-shape'
import { ChevronDown, ChevronRight } from 'lucide-react'
import type { KeyboardEvent, MouseEvent } from 'react'
import type { NavigatorNode } from '@/features/diff-panel/lib/navigator-tree'
import { cn } from '@/shared/lib/cn'
import type { LocalViewedStatus } from '../state/viewed-files-store'
import type { DiffCardLocalFileHandlers } from './DiffCardHeaderControls'
import { FileChangeBadges } from './FileChangeBadges'
import { FileModeNote, FileOmissionNote } from './FileTreeNotes'
import { FileTreeRowExtras } from './FileTreeRowExtras'

const INDENT_PX = 10
const ROW_PADDING_PX = 8

type RowClickHandler = (event: MouseEvent<HTMLDivElement>) => void
type RowKeyHandler = (event: KeyboardEvent<HTMLDivElement>) => void

function isClickHandler(value: unknown): value is RowClickHandler {
  return typeof value === 'function'
}

function isKeyHandler(value: unknown): value is RowKeyHandler {
  return typeof value === 'function'
}

export interface FileTreeRowExtraCallbacks {
  readonly viewedStatusOf?: (path: string) => LocalViewedStatus
  readonly commentCountOf?: (path: string) => number
  readonly localFileActions: DiffCardLocalFileHandlers | null
}

function RowLeadingGlyph({
  isFolder,
  expanded,
}: {
  readonly isFolder: boolean
  readonly expanded: boolean
}) {
  if (!isFolder) return <span className="size-3 shrink-0" />
  const ChevIcon = expanded ? ChevronDown : ChevronRight
  return <ChevIcon className="size-3 shrink-0 text-text-tertiary" />
}

function handleRowKeyDown(
  event: KeyboardEvent<HTMLDivElement>,
  libraryOnKeyDown: RowKeyHandler | undefined,
  isFolder: boolean,
  filePath: string,
  onFileClick: (path: string) => void,
) {
  // Never intercept Enter/Space from nested action buttons (Stage / Unstage / Revert).
  if (event.target !== event.currentTarget) return
  libraryOnKeyDown?.(event)
  if (!isFolder && (event.key === 'Enter' || event.key === ' ')) {
    event.preventDefault()
    onFileClick(filePath)
  }
}

function extractLibraryHandlers(itemProps: ReturnType<ItemInstance<NavigatorNode>['getProps']>) {
  const { onClick, onKeyDown } = uncheckedFields<{
    readonly onClick: RowClickHandler
    readonly onKeyDown: RowKeyHandler
  }>(itemProps)
  return {
    onClick: isClickHandler(onClick) ? onClick : undefined,
    onKeyDown: isKeyHandler(onKeyDown) ? onKeyDown : undefined,
  }
}

function FileTreeRowContent({
  data,
  isFolder,
  expanded,
  viewedStatus,
  extras,
}: {
  readonly data: NavigatorNode
  readonly isFolder: boolean
  readonly expanded: boolean
  readonly viewedStatus: LocalViewedStatus | undefined
  readonly extras: FileTreeRowExtraCallbacks
}) {
  return (
    <>
      <RowLeadingGlyph isFolder={isFolder} expanded={expanded} />
      <span
        className={cn(
          'truncate text-xs',
          data.isFile ? 'text-text-primary' : 'text-text-secondary',
          viewedStatus === 'viewed' && 'text-text-tertiary',
        )}
      >
        {data.name}
      </span>
      {data.omitted ? <FileOmissionNote omitted={data.omitted} /> : null}
      {data.changeNote ? <FileModeNote text={data.changeNote} /> : null}
      {data.stats ? <FileChangeBadges stats={data.stats} /> : null}
      {data.isFile ? (
        <FileTreeRowExtras
          filePath={data.path}
          {...(viewedStatus === undefined ? {} : { viewedStatus })}
          commentCount={extras.commentCountOf?.(data.path) ?? 0}
          localFileActions={extras.localFileActions}
        />
      ) : null}
    </>
  )
}

export function FileTreeRow({
  item,
  index,
  rowHeight,
  onFileClick,
  extras,
}: {
  readonly item: ItemInstance<NavigatorNode>
  readonly index: number
  readonly rowHeight: number
  readonly onFileClick: (path: string) => void
  readonly extras: FileTreeRowExtraCallbacks
}) {
  'use no memo'
  const data = item.getItemData()
  const isFolder = !data.isFile
  const itemProps = item.getProps()
  const library = extractLibraryHandlers(itemProps)
  const viewedStatus = data.isFile ? extras.viewedStatusOf?.(data.path) : undefined

  return (
    <div
      role="treeitem"
      aria-selected={item.isSelected()}
      {...itemProps}
      onClick={(event) => {
        library.onClick?.(event)
        if (!isFolder) onFileClick(data.path)
      }}
      onKeyDown={(event) =>
        handleRowKeyDown(event, library.onKeyDown, isFolder, data.path, onFileClick)
      }
      style={{
        position: 'absolute',
        insetInline: 0,
        top: `${String(index * rowHeight)}px`,
        paddingLeft: `${String(item.getItemMeta().level * INDENT_PX + ROW_PADDING_PX)}px`,
      }}
      className={cn(
        'group/file-row flex h-5.5 w-full cursor-pointer items-center gap-1.5 pr-1.5 text-left outline-none select-none',
        item.isFocused() && 'bg-bg-hover',
        item.isSelected() && 'bg-diff-highlight-bg',
        'hover:bg-bg-hover',
      )}
    >
      <FileTreeRowContent
        data={data}
        isFolder={isFolder}
        expanded={item.isExpanded()}
        viewedStatus={viewedStatus}
        extras={extras}
      />
    </div>
  )
}
