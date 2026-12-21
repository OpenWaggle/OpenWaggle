import { type ReactNode, useState } from 'react'
import { Popover } from '@/shared/ui/Popover'

interface DockPopoverProps {
  /** The trigger button, given whether the popover is open and what toggles it. */
  readonly trigger: (state: { readonly open: boolean; readonly toggle: () => void }) => ReactNode
  /** The panel, given what closes it. It is mounted only while open, so its state starts fresh. */
  readonly children: (close: () => void) => ReactNode
  readonly role?: 'menu' | 'dialog'
  readonly ariaLabel: string
  readonly className: string
  readonly placement?: 'top-start' | 'top-end'
}

/** A popover of the Waggle dock, anchored above the chip that opened it. */
export function DockPopover({
  trigger,
  children,
  role = 'dialog',
  ariaLabel,
  className,
  placement = 'top-start',
}: DockPopoverProps) {
  const [open, setOpen] = useState(false)
  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      placement={placement}
      role={role}
      ariaLabel={ariaLabel}
      className={className}
      trigger={trigger({ open, toggle: () => setOpen((current) => !current) })}
    >
      {children(() => setOpen(false))}
    </Popover>
  )
}
