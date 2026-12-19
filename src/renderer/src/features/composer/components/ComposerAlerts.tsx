import { X } from 'lucide-react'
import { Button } from '@/shared/ui/Button'

interface ComposerAlert {
  id: string
  message: string
  onDismiss?: () => void
  /** A button that acts on the message, such as Retry. */
  action?: { readonly label: string; readonly onClick: () => void }
}

interface ComposerAlertsProps {
  alerts: readonly ComposerAlert[]
}

export function ComposerAlerts({ alerts }: ComposerAlertsProps) {
  if (alerts.length === 0) return null

  return (
    <div className="mb-2 rounded-md border border-border bg-bg px-2.5 py-1.5 text-xs text-text-secondary">
      {alerts.map((alert) => (
        <div key={alert.id} className="flex items-start justify-between gap-2">
          <div>{alert.message}</div>
          {alert.action ? (
            <Button
              variant="unstyled"
              type="button"
              onClick={alert.action.onClick}
              className="ml-auto shrink-0 rounded-sm px-1 font-medium text-text-primary underline-offset-2 transition-colors hover:underline"
            >
              {alert.action.label}
            </Button>
          ) : null}
          {alert.onDismiss ? (
            <Button
              variant="unstyled"
              type="button"
              onClick={alert.onDismiss}
              className="mt-px shrink-0 rounded-sm p-0.5 text-text-tertiary transition-colors hover:text-text-primary"
              aria-label={`Dismiss message: ${alert.message}`}
              title="Dismiss message"
            >
              <X className="size-3.5" />
            </Button>
          ) : null}
        </div>
      ))}
    </div>
  )
}
