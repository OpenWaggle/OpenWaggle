import type { FileSuggestion } from '@shared/types/composer'
import { FileText, Folder } from 'lucide-react'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import { MentionTypeaheadPanel } from './MentionTypeaheadPanel'

const ICON_SIZE = 14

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
  if (items.length === 0) return null

  return (
    <MentionTypeaheadPanel position={position} highlightIndex={highlightIndex} onClose={onClose}>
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
    </MentionTypeaheadPanel>
  )
}
