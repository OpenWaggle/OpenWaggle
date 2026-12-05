import type { LucideIcon } from 'lucide-react'
import { useId } from 'react'
import { Button } from '@/shared/ui/Button'

/** One item of a Session row's menu. */
export function SessionMenuButton({
  icon: Icon,
  label,
  danger = false,
  disabled = false,
  description,
  onClick,
}: {
  readonly icon: LucideIcon
  readonly label: string
  readonly danger?: boolean
  readonly disabled?: boolean
  /** Why the item is disabled, shown under its label and read as its description. */
  readonly description?: string
  readonly onClick: () => void
}) {
  const descriptionId = useId()
  return (
    <Button
      variant="unstyled"
      type="button"
      disabled={disabled}
      onClick={onClick}
      {...(description ? { 'aria-label': label, 'aria-describedby': descriptionId } : {})}
      className={`flex w-full items-start gap-2 px-3 py-1.5 text-left text-xs text-text-secondary transition-colors enabled:hover:bg-bg-hover disabled:cursor-not-allowed disabled:opacity-50${danger ? ' hover:text-error' : ''}`}
    >
      <Icon className="mt-0.5 size-3 shrink-0" />
      <span className="flex flex-col gap-0.5">
        <span>{label}</span>
        {description ? (
          <span id={descriptionId} className="text-text-tertiary">
            {description}
          </span>
        ) : null}
      </span>
    </Button>
  )
}
