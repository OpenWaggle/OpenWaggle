import type { SessionTreeNode } from '@shared/types/session'
import { useEffect, useRef } from 'react'
import { useRightSidebarAutoFocus } from '@/shared/ui/right-sidebar-auto-focus'

interface SessionTreeFocusSyncInput {
  readonly clampedFocusIndex: number
  readonly rowRefs: React.RefObject<Map<string, HTMLButtonElement>>
  readonly treeRowsRef: React.RefObject<HTMLDivElement | null>
  readonly visibleNodes: readonly SessionTreeNode[]
}

export function useSessionTreeFocusSync(input: SessionTreeFocusSyncInput) {
  const hasFocusedTreeRowRef = useRef(false)
  // The first time, the tree takes focus only when the user opened it, not a Session switch.
  const mayTakeFocus = useRightSidebarAutoFocus()

  useEffect(() => {
    const node = input.visibleNodes[input.clampedFocusIndex]
    if (!node) {
      return
    }

    const activeElement = document.activeElement
    const focusIsInTreeRows = activeElement
      ? input.treeRowsRef.current?.contains(activeElement)
      : false
    if (hasFocusedTreeRowRef.current && !focusIsInTreeRows) {
      return
    }

    const firstFocus = !hasFocusedTreeRowRef.current
    hasFocusedTreeRowRef.current = true
    if (firstFocus && !mayTakeFocus) return
    input.rowRefs.current.get(String(node.id))?.focus()
  }, [input.visibleNodes, input.clampedFocusIndex, input.rowRefs, input.treeRowsRef, mayTakeFocus])
}
