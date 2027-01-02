import {
  hotkeysCoreFeature,
  type ItemInstance,
  selectionFeature,
  syncDataLoaderFeature,
} from '@headless-tree/core'
import { AssistiveTreeDescription, useTree } from '@headless-tree/react'
import type { GitFileDiff } from '@shared/types/git'
import { uncheckedFields } from '@shared/utils/object-shape'
import { type UIEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  buildNavigatorTree,
  NAVIGATOR_ROOT_ID,
  type NavigatorNode,
} from '@/features/diff-panel/lib/navigator-tree'
import type { LocalViewedStatus } from '../state/viewed-files-store'
import type { DiffCardLocalFileHandlers } from './DiffCardHeaderControls'
import { NO_UNTRACKED_NOTE, UntrackedNote, type UntrackedNoteState } from './FileTreeNotes'
import { FileTreeRow } from './FileTreeRow'

interface FileTreeProps {
  readonly files: readonly GitFileDiff[]
  readonly untracked?: UntrackedNoteState
  readonly onFileClick: (path: string) => void
  readonly viewedStatusOf?: (path: string) => LocalViewedStatus
  readonly commentCountOf?: (path: string) => number
  readonly localFileActions?: DiffCardLocalFileHandlers | null
}

const INDENT_PX = 10
const ROW_HEIGHT_REM = 1.375
const DEFAULT_ROOT_FONT_SIZE_PX = 16
const DEFAULT_ROW_HEIGHT_PX = ROW_HEIGHT_REM * DEFAULT_ROOT_FONT_SIZE_PX
const VIRTUAL_OVERSCAN_ROWS = 6
const FALLBACK_VIEWPORT_HEIGHT_PX = DEFAULT_ROW_HEIGHT_PX * 12

type ContainerRefCallback = (element: HTMLDivElement | null) => void

function isContainerRefCallback(value: unknown): value is ContainerRefCallback {
  return typeof value === 'function'
}

function currentRowHeight() {
  const rootFontSize = Number.parseFloat(getComputedStyle(document.documentElement).fontSize)
  return Number.isFinite(rootFontSize) && rootFontSize > 0
    ? rootFontSize * ROW_HEIGHT_REM
    : DEFAULT_ROW_HEIGHT_PX
}

const ROOT_NODE: NavigatorNode = { path: NAVIGATOR_ROOT_ID, name: 'Changed files', isFile: false }

function useNavigatorTree(
  files: readonly GitFileDiff[],
  scrollToItem: (item: ItemInstance<NavigatorNode>) => void,
) {
  const { nodes, childrenByPath } = useMemo(() => buildNavigatorTree(files), [files])
  const folderIds = useMemo(() => [...childrenByPath.keys()], [childrenByPath])
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set())
  const expandedItems = useMemo(
    () => folderIds.filter((id) => !collapsed.has(id)),
    [folderIds, collapsed],
  )

  return useTree<NavigatorNode>({
    rootItemId: NAVIGATOR_ROOT_ID,
    getItemName: (item) => item.getItemData().name,
    isItemFolder: (item) => !item.getItemData().isFile,
    dataLoader: {
      getItem: (itemId) => nodes.get(itemId) ?? ROOT_NODE,
      getChildren: (itemId) => [...(childrenByPath.get(itemId) ?? [])],
    },
    indent: INDENT_PX,
    scrollToItem,
    state: { expandedItems },
    setState: (updater) => {
      const next = typeof updater === 'function' ? updater({ expandedItems }) : updater
      if (next.expandedItems === undefined) return
      const nextExpanded = new Set(next.expandedItems)
      setCollapsed((prev) => {
        const computed = folderIds.filter((id) => !nextExpanded.has(id))
        if (computed.length === prev.size && computed.every((id) => prev.has(id))) return prev
        return new Set(computed)
      })
    },
    features: [syncDataLoaderFeature, selectionFeature, hotkeysCoreFeature],
  })
}

function useVirtualizedNavigator(files: readonly GitFileDiff[]) {
  const viewportRef = useRef<HTMLDivElement>(null)
  const [scrollTop, setScrollTop] = useState(0)
  const [viewportHeight, setViewportHeight] = useState(FALLBACK_VIEWPORT_HEIGHT_PX)
  const [rowHeight, setRowHeight] = useState(currentRowHeight)
  const scrollToItem = useCallback((item: ItemInstance<NavigatorNode>) => {
    const viewport = viewportRef.current
    if (viewport === null) return
    const index = item.getItemMeta().index
    const measuredRowHeight = currentRowHeight()
    const rowTop = index * measuredRowHeight
    const rowBottom = rowTop + measuredRowHeight
    const visibleBottom = viewport.scrollTop + viewport.clientHeight
    let nextScrollTop = viewport.scrollTop
    if (rowTop < viewport.scrollTop) nextScrollTop = rowTop
    if (rowTop >= viewport.scrollTop && rowBottom > visibleBottom) {
      nextScrollTop = rowBottom - viewport.clientHeight
    }
    if (nextScrollTop === viewport.scrollTop) return
    viewport.scrollTo({ top: nextScrollTop })
    setScrollTop(nextScrollTop)
  }, [])
  const tree = useNavigatorTree(files, scrollToItem)
  const items = tree.getItems().filter((item) => item.getItemData().path !== NAVIGATOR_ROOT_ID)

  useEffect(() => {
    const viewport = viewportRef.current
    if (viewport === null || typeof ResizeObserver === 'undefined') return
    const updateHeight = () => {
      if (viewport.clientHeight > 0) setViewportHeight(viewport.clientHeight)
      setRowHeight(currentRowHeight())
    }
    updateHeight()
    const observer = new ResizeObserver(updateHeight)
    observer.observe(viewport)
    const rootObserver = new MutationObserver(updateHeight)
    rootObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['style'],
    })
    return () => {
      observer.disconnect()
      rootObserver.disconnect()
    }
  }, [])

  const firstVisibleIndex = Math.floor(scrollTop / rowHeight)
  const startIndex = Math.max(0, firstVisibleIndex - VIRTUAL_OVERSCAN_ROWS)
  const visibleRowCount = Math.ceil(viewportHeight / rowHeight)
  const endIndex = Math.min(
    items.length,
    firstVisibleIndex + visibleRowCount + VIRTUAL_OVERSCAN_ROWS,
  )
  const visibleRows = items
    .slice(startIndex, endIndex)
    .map((item, offset) => ({ item, index: startIndex + offset }))
  const focusedIndex = items.findIndex((item) => item.isFocused())
  if (focusedIndex >= 0 && (focusedIndex < startIndex || focusedIndex >= endIndex)) {
    const focusedItem = items[focusedIndex]
    if (focusedItem !== undefined) visibleRows.push({ item: focusedItem, index: focusedIndex })
  }
  const containerProps = tree.getContainerProps()
  const { ref: libraryContainerRef } = uncheckedFields<{ readonly ref: ContainerRefCallback }>(
    containerProps,
  )
  const treeContainerRef = isContainerRefCallback(libraryContainerRef)
    ? libraryContainerRef
    : undefined
  const handleContainerRef = useCallback(
    (element: HTMLDivElement | null) => {
      viewportRef.current = element
      treeContainerRef?.(element)
    },
    [treeContainerRef],
  )
  const handleScroll = useCallback((event: UIEvent<HTMLDivElement>) => {
    setScrollTop(event.currentTarget.scrollTop)
    if (event.currentTarget.clientHeight > 0) setViewportHeight(event.currentTarget.clientHeight)
  }, [])

  return { tree, containerProps, handleContainerRef, handleScroll, items, rowHeight, visibleRows }
}

export function FileTree({
  files,
  untracked = NO_UNTRACKED_NOTE,
  onFileClick,
  viewedStatusOf,
  commentCountOf,
  localFileActions = null,
}: FileTreeProps) {
  // React Compiler must not memoize this component (@headless-tree mutates in place).
  'use no memo'

  const { tree, containerProps, handleContainerRef, handleScroll, items, rowHeight, visibleRows } =
    useVirtualizedNavigator(files)
  const extras = {
    ...(viewedStatusOf === undefined ? {} : { viewedStatusOf }),
    ...(commentCountOf === undefined ? {} : { commentCountOf }),
    localFileActions,
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col py-2">
      <div
        {...containerProps}
        ref={handleContainerRef}
        onScroll={handleScroll}
        className="min-h-0 flex-1 overflow-auto outline-none"
      >
        <AssistiveTreeDescription tree={tree} />
        <div
          className="relative w-full"
          data-navigator-virtual-space="true"
          style={{ height: `${String(items.length * rowHeight)}px` }}
        >
          {visibleRows.map(({ item, index }) => (
            <FileTreeRow
              key={item.getId()}
              item={item}
              index={index}
              rowHeight={rowHeight}
              onFileClick={onFileClick}
              extras={extras}
            />
          ))}
        </div>
      </div>
      <UntrackedNote state={untracked} />
    </div>
  )
}
