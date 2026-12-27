import type { MessageScheduledTaskOrigin } from '@shared/types/agent'
import type { MessageChangeRequestWatchOrigin } from '@shared/types/change-request-watch'
import type { UIMessage } from '@shared/types/chat-ui'
import { CalendarClock, Eye, HeartPulse, type LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'

function timeLabel(createdAt: Date) {
  return createdAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

/**
 * The muted line above a user message the Host delivered, so it never reads as the user's own:
 * a Scheduled task run's prompt (CONTEXT.md: Scheduled task run) or a Change request watch's
 * message. The Host recorded the origin with the message.
 */
function HostMessageProvenance({
  icon: Icon,
  label,
  data,
  createdAt,
}: {
  readonly icon: LucideIcon
  readonly label: string
  readonly data: Readonly<Record<`data-${string}`, string>>
  readonly createdAt: Date | undefined
}) {
  const valid = createdAt !== undefined && Number.isFinite(createdAt.getTime())
  return (
    <div
      className="flex min-w-0 max-w-full items-center gap-1 text-xs text-text-tertiary"
      {...data}
    >
      <Icon aria-hidden="true" className="size-3 shrink-0" />
      <span className="truncate">{label}</span>
      {valid ? (
        <time
          className="shrink-0 text-text-muted"
          dateTime={createdAt.toISOString()}
          title={createdAt.toLocaleString()}
        >
          {timeLabel(createdAt)}
        </time>
      ) : null}
    </div>
  )
}

function scheduledProvenance(origin: MessageScheduledTaskOrigin) {
  return {
    icon: origin.kind === 'heartbeat' ? HeartPulse : CalendarClock,
    label: `Scheduled · ${origin.name}`,
    data: { 'data-scheduled-task-provenance': origin.kind ?? 'unknown' },
  }
}

/**
 * `!12` for a GitLab merge request's address (its `/-/merge_requests/` path, on any host), `#12`
 * for any other, as `changeRequestNumberText` writes it. Written out here: that module is a
 * chunk of its own, which this surface would then wait for (`renderer.chat-ready.requests`).
 */
function numberOfAddress(url: string, number: number) {
  const gitlab = /^https?:\/\/[^/]+\/(?:[^?#]*\/)?-\/merge_requests\/\d+(?:[/?#]|$)/u.test(url)
  return `${gitlab ? '!' : '#'}${String(number)}`
}

function watchProvenance(origin: MessageChangeRequestWatchOrigin) {
  // The origin keeps the address, which says the provider: `!12` on GitLab.
  const reference = origin.number === null ? origin.url : numberOfAddress(origin.url, origin.number)
  const title = origin.title === null || origin.title === '' ? '' : ` ${origin.title}`
  return {
    icon: Eye,
    label: `Watch · ${reference}${title}`,
    data: { 'data-change-request-watch-provenance': origin.url },
  }
}

/** A user message row, with the Host's provenance above it when the Host delivered it. */
export function ScheduledMessageFrame({
  message,
  children,
}: {
  readonly message: UIMessage
  readonly children: ReactNode
}) {
  const scheduledTask = message.metadata?.scheduledTask
  const watch = message.metadata?.changeRequestWatch
  const provenance = scheduledTask
    ? scheduledProvenance(scheduledTask)
    : watch
      ? watchProvenance(watch)
      : null
  if (!provenance) return children
  return (
    <div className="flex w-full flex-col items-end gap-1">
      <HostMessageProvenance {...provenance} createdAt={message.createdAt} />
      {children}
    </div>
  )
}
