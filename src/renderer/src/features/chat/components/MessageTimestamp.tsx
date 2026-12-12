import { useNow } from '@/shared/hooks/useNow'
import { formatRelativeTime } from '@/shared/lib/format'

/**
 * When a message was sent, as a relative age ("5m ago") with the exact date and time on hover.
 * It sits in the action row under a prompt or a reply and stays visible when the actions fade.
 */
export function MessageTimestamp({ createdAt }: { readonly createdAt: Date | undefined }) {
  const now = useNow()
  if (createdAt === undefined || !Number.isFinite(createdAt.getTime())) return null
  return (
    <time
      className="shrink-0 whitespace-nowrap text-xs tabular-nums text-text-muted"
      dateTime={createdAt.toISOString()}
      title={createdAt.toLocaleString()}
      data-message-timestamp="true"
    >
      {formatRelativeTime(createdAt.getTime(), now)}
    </time>
  )
}
