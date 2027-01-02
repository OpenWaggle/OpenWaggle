import { ChevronDown, Plus, X } from 'lucide-react'
import { type ReactNode, useEffect, useRef } from 'react'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import { Popover } from '@/shared/ui/Popover'

/**
 * One chip for a filter (story 36, and the design's "+ Project", "+ Checks", "+ Label"): a quiet
 * dashed chip with a plus while the filter is off, which opens the filter's choices; once a value
 * is chosen a solid chip naming it ("Checks: Failing") that opens them again, and a control that
 * clears it.
 */
export function PullRequestFilterChip({
  name,
  value,
  role,
  open,
  onOpenChange,
  onClear,
  children,
}: {
  readonly name: string
  /** The chosen value as words, or null while the filter is off or being chosen. */
  readonly value: string | null
  /** A list of values is a menu; a typed value is a small dialog. */
  readonly role: 'menu' | 'dialog'
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
  readonly onClear: () => void
  readonly children: ReactNode
}) {
  const label = value === null ? name : `${name}: ${value}`
  const trigger = useRef<HTMLButtonElement>(null)
  /** Whether the panel is open, and the value the chip had when it opened. */
  const was = useRef({ open, openedOn: value })
  // A choice closes the panel and lands focus on the chip, which now names it: a chip just chosen
  // from "+ Filter" takes it from that menu's button, any other only when focus went nowhere.
  useEffect(() => {
    const closed = was.current.open && !open
    const firstValue = was.current.openedOn === null && value !== null
    if (open && !was.current.open) was.current = { open, openedOn: value }
    else was.current = { ...was.current, open }
    const lost = document.activeElement === null || document.activeElement === document.body
    if (closed && (firstValue || lost)) trigger.current?.focus()
  }, [open, value])
  return (
    <span
      data-filter-chip={name}
      className={cn(
        'flex h-6 max-w-full min-w-0 items-center rounded-md border text-xs',
        value === null
          ? 'border-dashed border-border-light text-text-tertiary transition-colors hover:border-text-muted hover:text-text-secondary'
          : 'border-border-light bg-bg-hover text-text-primary',
      )}
    >
      <Popover
        open={open}
        onOpenChange={onOpenChange}
        placement="bottom-start"
        role={role}
        ariaLabel={name}
        className={cn('py-1', role === 'menu' ? 'max-h-72 w-56 overflow-y-auto' : 'w-64')}
        trigger={
          <Button
            ref={trigger}
            variant="unstyled"
            title={label}
            aria-expanded={open}
            onClick={() => onOpenChange(!open)}
            className={cn(
              'flex h-6 min-w-0 items-center gap-1 rounded-md pl-2',
              value === null ? 'pr-2' : 'pr-1 hover:text-text-primary',
            )}
          >
            {value === null ? <Plus aria-hidden="true" className="size-3 shrink-0" /> : null}
            <span className="min-w-0 truncate">{label}</span>
            {value === null ? null : (
              <ChevronDown aria-hidden="true" className="size-3 shrink-0 text-text-tertiary" />
            )}
          </Button>
        }
      >
        {open ? children : null}
      </Popover>
      {value === null ? null : (
        <Button
          variant="unstyled"
          aria-label={`Clear the ${name} filter`}
          title={`Clear the ${name} filter`}
          onClick={onClear}
          className="flex h-6 shrink-0 items-center rounded-r-md px-1.5 text-text-tertiary hover:text-text-primary"
        >
          <X aria-hidden="true" className="size-3" />
        </Button>
      )}
    </span>
  )
}

/** "+ Filter": a quiet chip whose menu lists the filters the bar has no chip for and that are not set. */
export function PullRequestAddFilter({
  open,
  onOpenChange,
  children,
}: {
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
  readonly children: ReactNode
}) {
  return (
    <Popover
      open={open}
      onOpenChange={onOpenChange}
      placement="bottom-start"
      role="menu"
      ariaLabel="Add a filter"
      className="w-44 py-1"
      trigger={
        <Button
          variant="unstyled"
          data-filter-add=""
          aria-expanded={open}
          onClick={() => onOpenChange(!open)}
          className="flex h-6 shrink-0 items-center gap-1 rounded-md border border-dashed border-border-light px-2 text-xs text-text-tertiary transition-colors hover:border-text-muted hover:text-text-secondary"
        >
          <Plus aria-hidden="true" className="size-3" />
          Filter
        </Button>
      }
    >
      {children}
    </Popover>
  )
}
