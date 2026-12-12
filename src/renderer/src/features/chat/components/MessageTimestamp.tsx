import { useMessageClock } from '../state/message-clock'
import { formatRelativeTime } from '@/shared/lib/format'

/**
 * When a message was sent, as a relative age ("5m ago") with the exact date and time on hover.
 * It sits in the action row under a prompt or a reply and stays visible when the actions fade.
 */
export function MessageTimestamp({ createdAt }: { readonly createdAt: Date | undefined }) {
  const now = useMessageClock()
  if (createdAt === undefined || !Number.isFinite(createdAt.getTime())) return null
  return (
    <time
      // A pasted age is stale: not selectable, and a transcript Copy leaves it out.
      className="shrink-0 select-none whitespace-nowrap text-xs tabular-nums text-text-muted"
      dateTime={createdAt.toISOString()}
      title={createdAt.toLocaleString()}
      data-message-timestamp="true"
      data-copy-skip=""
    >
      {formatRelativeTime(createdAt.getTime(), now)}
    </time>
  )
}
