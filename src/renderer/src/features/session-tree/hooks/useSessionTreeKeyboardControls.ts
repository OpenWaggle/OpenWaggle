import type { SessionTreeNode } from '@shared/types/session'
import { useEscapeHotkey } from '@/shared/hooks/useEscapeHotkey'
import { type StableHotkeyOptions, useStableHotkey } from '@/shared/hooks/useStableHotkey'
import {
  findFirstVisibleChildIndex,
  findVisibleParentIndex,
  moveSessionTreeFocus,
} from '../lib/session-tree-visibility'
import type { SessionTreeRow } from '../model'

interface SessionTreeKeyboardControlsInput {
  readonly clampedFocusIndex: number
  readonly focusIndex: number
  readonly rowExpandedNodeIds: readonly SessionTreeNode['id'][]
  readonly visibleRows: readonly SessionTreeRow[]
  readonly onClose: () => void
  readonly onFocusIndex: (index: number) => void
  readonly onSelectNode: (node: SessionTreeNode) => void
  readonly onToggleNodeExpanded: (row: SessionTreeRow) => void
}

function isExpandedNode(node: SessionTreeNode, expandedNodeIds: readonly SessionTreeNode['id'][]) {
  return expandedNodeIds.some((expandedNodeId) => String(expandedNodeId) === String(node.id))
}

export function useSessionTreeKeyboardControls(input: SessionTreeKeyboardControlsInput) {
  const enabled = input.visibleRows.length > 0

  function moveFocus(direction: 'next' | 'previous') {
    input.onFocusIndex(
      moveSessionTreeFocus({
        currentIndex: input.focusIndex,
        visibleCount: input.visibleRows.length,
        direction,
      }),
    )
  }

  function selectFocusedNode() {
    const focusedRow = input.visibleRows[input.clampedFocusIndex]
    if (focusedRow) {
      input.onSelectNode(focusedRow.node)
    }
  }

  function expandFocusedNode() {
    const focusedRow = input.visibleRows[input.clampedFocusIndex]
    if (!focusedRow) {
      return
    }
    if (isExpandedNode(focusedRow.node, input.rowExpandedNodeIds)) {
      input.onFocusIndex(findFirstVisibleChildIndex(input.visibleRows, input.clampedFocusIndex))
      return
    }
    if (focusedRow.hasExpandableChildren) {
      input.onToggleNodeExpanded(focusedRow)
    }
  }

  function collapseFocusedNode() {
    const focusedRow = input.visibleRows[input.clampedFocusIndex]
    if (!focusedRow) {
      return
    }
    if (isExpandedNode(focusedRow.node, input.rowExpandedNodeIds)) {
      input.onToggleNodeExpanded(focusedRow)
      return
    }
    input.onFocusIndex(findVisibleParentIndex(input.visibleRows, input.clampedFocusIndex))
  }

  /*
   * Arrows and Enter skip only text fields (the filter field): a focused row is a button, and the
   * library default would leave it Enter and leave the arrows to any ARIA widget around the tree.
   */
  const rowKeyOptions = {
    enabled,
    preventDefault: true,
    stopPropagation: true,
    ignoreInputs: true,
    conflictBehavior: 'warn',
  } satisfies StableHotkeyOptions

  useEscapeHotkey(input.onClose)
  useStableHotkey('ArrowDown', () => moveFocus('next'), rowKeyOptions)
  useStableHotkey('ArrowUp', () => moveFocus('previous'), rowKeyOptions)
  // The composer's voice Enter shares the key.
  useStableHotkey('Enter', selectFocusedNode, { ...rowKeyOptions, conflictBehavior: 'allow' })
  useStableHotkey('ArrowRight', expandFocusedNode, rowKeyOptions)
  useStableHotkey('ArrowLeft', collapseFocusedNode, rowKeyOptions)
}
