import { useEffect, useEffectEvent } from 'react'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import type { CommandPaletteItem } from '../model'

interface CommandPaletteItemButtonProps {
  readonly item: CommandPaletteItem
  readonly highlighted: boolean
  readonly index: number
  readonly onHighlightIndexChange: (index: number) => void
  /** Set when the item is an `option` of a combobox listbox; it then stays out of the Tab order. */
  readonly optionId?: string
}

export function CommandPaletteItemButton({
  item,
  highlighted,
  index,
  onHighlightIndexChange,
  optionId,
}: CommandPaletteItemButtonProps) {
  useHighlightIntent(item, highlighted)
  return (
    <Button
      variant="unstyled"
      type="button"
      id={optionId}
      role={optionId ? 'option' : 'menuitem'}
      tabIndex={optionId ? -1 : undefined}
      aria-selected={optionId ? highlighted : undefined}
      disabled={item.disabled}
      aria-disabled={item.disabled}
      data-highlighted={highlighted}
      onClick={item.action}
      onMouseDown={(event) => event.preventDefault()}
      onMouseEnter={() => onHighlightIndexChange(index)}
      className={cn(
        'flex h-10 w-full items-center gap-2.5 px-3.5 text-left transition-colors',
        highlighted
          ? 'bg-bg-tertiary text-text-primary'
          : 'text-text-secondary hover:bg-bg-tertiary/50',
        item.disabled && 'cursor-not-allowed opacity-60 hover:bg-transparent',
      )}
    >
      <span className={cn('shrink-0', highlighted ? 'text-text-primary' : 'text-text-muted')}>
        {item.icon}
      </span>
      <span className="shrink-0 text-sm font-medium">{item.label}</span>
      {item.description ? (
        <span className="truncate text-xs text-text-muted">{item.description}</span>
      ) : null}
      <CommandPaletteTrailingContent item={item} />
    </Button>
  )
}

/**
 * How long an item stays highlighted before its intent runs: arrowing or sweeping past an item
 * runs nothing, resting on it does.
 */
const COMMAND_PALETTE_INTENT_MS = 100

/** Runs the item's intent once it has stayed highlighted, by the pointer or the arrow keys. */
function useHighlightIntent(item: CommandPaletteItem, highlighted: boolean) {
  const runIntent = useEffectEvent(() => item.onIntent?.())
  const hasIntent = item.onIntent !== undefined
  useEffect(() => {
    if (!highlighted || !hasIntent) return
    const timer = setTimeout(runIntent, COMMAND_PALETTE_INTENT_MS)
    return () => clearTimeout(timer)
  }, [highlighted, hasIntent])
}

interface CommandPaletteTrailingContentProps {
  readonly item: CommandPaletteItem
}

function CommandPaletteTrailingContent({ item }: CommandPaletteTrailingContentProps) {
  if (!item.trailing && !item.trailingBadge) return null

  return (
    <span className="ml-auto flex shrink-0 items-center gap-2">
      {item.trailingBadge ? (
        <span className="rounded-full bg-bg-tertiary px-1.5 py-0.5 text-xs font-medium text-text-muted">
          {item.trailingBadge}
        </span>
      ) : null}
      {item.trailing ? <span className="text-xs text-text-muted">{item.trailing}</span> : null}
    </span>
  )
}
