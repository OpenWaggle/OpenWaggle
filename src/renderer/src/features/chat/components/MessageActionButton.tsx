import type { ReactNode } from 'react'
import { Button } from '@/shared/ui/Button'

/** An icon button in the row under a prompt or a reply: Edit or Continue, Fork, Copy. */
export function MessageActionButton({
  label,
  onClick,
  children,
}: {
  readonly label: string
  readonly onClick: () => void
  readonly children: ReactNode
}) {
  return (
    <Button
      variant="unstyled"
      type="button"
      title={label}
      aria-label={label}
      onClick={onClick}
      className="flex cursor-pointer items-center rounded p-0.5 text-text-muted transition-colors hover:text-text-secondary"
    >
      {children}
    </Button>
  )
}
