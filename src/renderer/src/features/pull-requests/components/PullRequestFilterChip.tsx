import { ChevronDown, Plus } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import { Popover } from '@/shared/ui/Popover'

/**
 * One filter chip (story 36). Off, it reads "+ Project" in a dashed outline; on, it names its value
 * ("Checks: Failing"). Either way it opens the filter's choices, which include turning it off.
 */
export function PullRequestFilterChip({
  name,
  value,
  role,
  children,
}: {
  readonly name: string
  /** The chosen value as words, or null while the filter is off. */
  readonly value: string | null
  /** A list of values is a menu; a typed value is a small dialog. */
  readonly role: 'menu' | 'dialog'
  /** The panel's content; `close` ends the choice. */
  readonly children: (close: () => void) => ReactNode
}) {
  const [open, setOpen] = useState(false)
  const label = value === null ? name : `${name}: ${value}`
  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      placement="bottom-start"
      role={role}
      ariaLabel={name}
      className={cn('py-1', role === 'menu' ? 'max-h-72 w-56 overflow-y-auto' : 'w-64')}
      trigger={
        <Button
          variant="unstyled"
          title={label}
          onClick={() => setOpen(!open)}
          className={cn(
            'flex h-6 max-w-56 items-center gap-1 rounded-md border px-2 text-xs transition-colors',
            value === null
              ? 'border-dashed border-border-light text-text-tertiary hover:border-text-muted hover:text-text-secondary'
              : 'border-border-light bg-bg-hover text-text-primary hover:bg-bg-active',
          )}
        >
          {value === null ? <Plus aria-hidden="true" className="size-3 shrink-0" /> : null}
          <span className="min-w-0 truncate">{label}</span>
          {value === null ? null : <ChevronDown aria-hidden="true" className="size-3 shrink-0" />}
        </Button>
      }
    >
      {children(() => setOpen(false))}
    </Popover>
  )
}
