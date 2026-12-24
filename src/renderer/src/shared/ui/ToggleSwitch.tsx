import type { MouseEvent } from 'react'
import { cn } from '@/shared/lib/cn'

type ToggleSwitchSize = 'compact' | 'default'

interface ToggleSwitchProps {
  readonly checked: boolean
  readonly onCheckedChange: (checked: boolean) => void
  readonly label: string
  /** The ID of the element that says more about the switch, such as why it is locked. */
  readonly describedBy?: string
  readonly disabled?: boolean
  readonly className?: string
  readonly size?: ToggleSwitchSize
  readonly stopPropagation?: boolean
  /**
   * Keeps a disabled switch focusable (only `aria-disabled`), for a switch that is disabled while
   * its own change is saved: a natively disabled button drops focus to the page.
   */
  readonly focusableWhenDisabled?: boolean
}

const TRACK_CLASS: Record<ToggleSwitchSize, string> = {
  compact: 'h-4 w-7',
  default: 'h-5 w-9',
}

const THUMB_CLASS: Record<ToggleSwitchSize, string> = {
  compact: 'size-3',
  default: 'size-3.5',
}

const THUMB_OFFSET_CLASS: Record<ToggleSwitchSize, { readonly on: string; readonly off: string }> =
  {
    compact: { on: 'translate-x-3.5', off: 'translate-x-0.5' },
    default: { on: 'translate-x-5', off: 'translate-x-0.5' },
  }

export function ToggleSwitch({
  checked,
  onCheckedChange,
  label,
  describedBy,
  disabled = false,
  className,
  size = 'default',
  stopPropagation = false,
  focusableWhenDisabled = false,
}: ToggleSwitchProps) {
  function toggle() {
    if (!disabled) {
      onCheckedChange(!checked)
    }
  }

  function toggleFromClick(event: MouseEvent<HTMLButtonElement>) {
    if (stopPropagation) {
      event.stopPropagation()
    }
    toggle()
  }

  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-disabled={disabled}
      aria-label={label}
      aria-describedby={describedBy}
      disabled={disabled && !focusableWhenDisabled}
      onClick={toggleFromClick}
      className={cn(
        'inline-flex shrink-0 items-center rounded-full transition-colors',
        disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer',
        checked ? 'bg-accent-fill' : 'bg-switch-track',
        TRACK_CLASS[size],
        className,
      )}
    >
      <span
        className={cn(
          'block rounded-full transition-transform',
          checked ? 'bg-switch-thumb' : 'bg-text-tertiary',
          THUMB_CLASS[size],
          checked ? THUMB_OFFSET_CLASS[size].on : THUMB_OFFSET_CLASS[size].off,
        )}
      />
    </button>
  )
}
