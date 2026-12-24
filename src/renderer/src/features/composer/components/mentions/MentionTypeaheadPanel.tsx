import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import type { MentionPanelProps } from '@/features/change-request-links/model'
import { useKeepPanelInsideWindow } from '@/shared/hooks/useKeepPanelInsideWindow'
import { usePressElsewhereCloses } from '@/shared/hooks/usePressElsewhereCloses'
import { cn } from '@/shared/lib/cn'

const MAX_VISIBLE_ITEMS = 8
const ITEM_HEIGHT_PX = 32

/**
 * The panel a mention list opens in, above the caret: it keeps inside the window, closes on a
 * press elsewhere and scrolls the highlighted row into view. The `@` and `#` lists share it.
 */
export function MentionTypeaheadPanel({
  position,
  highlightIndex,
  onClose,
  children,
}: MentionPanelProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  // The list hangs from the caret, so near a narrow window's right edge it moves left.
  const noAnchorElement = useRef<Element>(null)
  useKeepPanelInsideWindow({
    enabled: true,
    panelRef: containerRef,
    anchorRef: noAnchorElement,
    anchorPoint: position,
  })

  useEffect(() => {
    const highlighted = containerRef.current?.children[highlightIndex]
    if (highlighted instanceof HTMLElement) {
      highlighted.scrollIntoView({ block: 'nearest' })
    }
  }, [highlightIndex])

  usePressElsewhereCloses(containerRef, onClose)

  return createPortal(
    <div
      ref={containerRef}
      className={cn(
        'fixed z-50 min-w-70 max-w-100 rounded-lg border border-border-light bg-bg-secondary',
        'shadow-lg overflow-y-auto py-1',
      )}
      style={{
        bottom: window.innerHeight - position.top,
        left: position.left,
        maxHeight: MAX_VISIBLE_ITEMS * ITEM_HEIGHT_PX,
      }}
    >
      {children}
    </div>,
    document.body,
  )
}
