import type { ReactNode } from 'react'
import { Button } from '@/shared/ui/Button'

/** An icon button in the row under a prompt or a reply: Edit or Continue, Fork, Copy. */
export function MessageActionButton({
  label,
  detail,
  onClick,
  disabledReason,
  children,
}: {
  readonly label: string
  /** What it does, where the label alone does not say. */
  readonly detail?: string
  readonly onClick: () => void
  /** Why the action is not available now: it shows disabled, and the tooltip says why. */
  readonly disabledReason?: string
  readonly children: ReactNode
}) {
  return (
    <Button
      variant="unstyled"
      type="button"
      title={label}
      aria-description={disabledReason ?? detail}
      disabled={disabledReason !== undefined}
      aria-label={label}
      onClick={onClick}
      className="flex cursor-pointer items-center rounded p-0.5 text-text-muted transition-colors enabled:hover:text-text-secondary disabled:cursor-not-allowed disabled:opacity-50"
    >
      {children}
    </Button>
  )
}
