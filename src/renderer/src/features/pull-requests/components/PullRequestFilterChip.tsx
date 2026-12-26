import { ChevronDown, Plus, X } from 'lucide-react'
import { type ReactNode, type Ref, useEffect, useRef } from 'react'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import { Popover } from '@/shared/ui/Popover'

/**
 * A filter that is set, or just chosen from "+ Filter" (story 36): a solid chip naming its value
 * ("Checks: Failing") that opens the filter's choices, and a control that clears it. A filter just
 * chosen has no value yet, so it names only itself and offers no clear.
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
  /** The chosen value as words, or null while it is being chosen. */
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
    <span className="flex h-6 max-w-full min-w-0 items-center rounded-md border border-border-light bg-bg-hover text-xs text-text-primary">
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
              'flex h-6 min-w-0 items-center gap-1 rounded-md pl-2 hover:text-text-primary',
              value === null ? 'pr-2' : 'pr-1',
            )}
          >
            <span className="min-w-0 truncate">{label}</span>
            <ChevronDown aria-hidden="true" className="size-3 shrink-0 text-text-tertiary" />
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

/** "+ Filter": a quiet chip whose menu lists the filters not yet set. */
export function PullRequestAddFilter({
  ref,
  open,
  onOpenChange,
  children,
}: {
  readonly ref: Ref<HTMLButtonElement>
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
          ref={ref}
          variant="unstyled"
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
