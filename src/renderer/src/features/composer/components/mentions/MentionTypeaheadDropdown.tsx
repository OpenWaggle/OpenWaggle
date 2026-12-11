import type { FileSuggestion } from '@shared/types/composer'
import { FileText, Folder } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { useKeepPanelInsideWindow } from '@/shared/hooks/useKeepPanelInsideWindow'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'

const ICON_SIZE = 14
const MAX_VISIBLE_ITEMS = 8
const ITEM_HEIGHT_PX = 32

interface MentionTypeaheadDropdownProps {
  items: FileSuggestion[]
  highlightIndex: number
  position: { top: number; left: number }
  onSelect: (item: FileSuggestion) => void
  onClose: () => void
}

export function MentionTypeaheadDropdown({
  items,
  highlightIndex,
  position,
  onSelect,
  onClose,
}: MentionTypeaheadDropdownProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  // The list hangs from the caret, so near a narrow window's right edge it moves left.
  const noAnchorElement = useRef<Element>(null)
  useKeepPanelInsideWindow({
    enabled: items.length > 0,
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

  // Typing opened the list, not a press, so a press elsewhere closes it and still acts: Send sends
  // and a click in the editor places the caret. `useClickOutside` is for menus the user opened.
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      const target = event.target
      if (
        containerRef.current &&
        target instanceof Node &&
        !containerRef.current.contains(target)
      ) {
        onClose()
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [onClose])

  if (items.length === 0) return null

  const maxHeight = MAX_VISIBLE_ITEMS * ITEM_HEIGHT_PX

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
        maxHeight,
      }}
    >
      {items.map((item, index) => {
        const dirPart = item.path.includes('/')
          ? item.path.slice(0, item.path.lastIndexOf('/') + 1)
          : ''
        return (
          <Button
            variant="unstyled"
            key={item.path}
            type="button"
            className={cn(
              'flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm',
              index === highlightIndex ? 'bg-bg-hover' : 'hover:bg-bg-hover',
            )}
            onMouseDown={(e) => {
              e.preventDefault()
              onSelect(item)
            }}
          >
            {item.isDirectory ? (
              <Folder size={ICON_SIZE} className="shrink-0 text-text-tertiary" />
            ) : (
              <FileText size={ICON_SIZE} className="shrink-0 text-text-tertiary" />
            )}
            <span className="truncate">
              {dirPart && <span className="text-text-muted">{dirPart}</span>}
              <span className="text-text-primary font-medium">{item.basename}</span>
            </span>
          </Button>
        )
      })}
    </div>,
    document.body,
  )
}
