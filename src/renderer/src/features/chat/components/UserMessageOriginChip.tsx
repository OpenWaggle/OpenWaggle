import { matchBy } from '@openwaggle/ts-match'
import type { MessageScheduledTaskOrigin, MessageSenderOrigin } from '@shared/types/agent'
import type { MessageChangeRequestWatchOrigin } from '@shared/types/change-request-watch'
import type { UIMessage } from '@shared/types/chat-ui'
import {
  CalendarClock,
  Crown,
  Eye,
  HeartPulse,
  type LucideIcon,
  MessageSquareText,
  Plug,
  Terminal,
} from 'lucide-react'
import { cn } from '@/shared/lib/cn'

export interface ResolvedUserMessageOrigin {
  readonly icon: LucideIcon
  readonly iconClassName: string
  readonly label: string
  readonly detail: string
  readonly data: Readonly<Record<`data-${string}`, string>>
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

function scheduledOrigin(origin: MessageScheduledTaskOrigin) {
  const resolved: ResolvedUserMessageOrigin = {
    icon: origin.kind === 'heartbeat' ? HeartPulse : CalendarClock,
    iconClassName: 'text-series-6',
    label: `Scheduled · ${origin.name}`,
    detail: `Scheduled task: ${origin.name}`,
    data: { 'data-scheduled-task-provenance': origin.kind ?? 'unknown' },
  }
  return resolved
}

function watchOrigin(origin: MessageChangeRequestWatchOrigin) {
  const reference = origin.number === null ? origin.url : numberOfAddress(origin.url, origin.number)
  const title = origin.title === null || origin.title === '' ? '' : ` ${origin.title}`
  const resolved: ResolvedUserMessageOrigin = {
    icon: Eye,
    iconClassName: 'text-series-6',
    label: `Watch · ${reference}${title}`,
    detail: `Change request watch: ${origin.url}`,
    data: { 'data-change-request-watch-provenance': origin.url },
  }
  return resolved
}

function senderOrigin(sender: MessageSenderOrigin) {
  return matchBy(sender, 'kind')
    .returnType<ResolvedUserMessageOrigin>()
    .with('queen', () => ({
      icon: Crown,
      iconClassName: 'text-series-1',
      label: 'Queen',
      detail: 'Sent by the Hive Queen',
      data: { 'data-message-sender-origin': 'queen' },
    }))
    .with('worker', ({ label }) => ({
      icon: MessageSquareText,
      iconClassName: 'text-series-2',
      label: label ? `Worker · ${label}` : 'Worker',
      detail: label ? `Sent by Worker: ${label}` : 'Sent by a Worker',
      data: { 'data-message-sender-origin': 'worker' },
    }))
    .with('session', ({ label }) => ({
      icon: MessageSquareText,
      iconClassName: 'text-series-2',
      label: label ? `Session · ${label}` : 'Another session',
      detail: label ? `Sent by Session: ${label}` : 'Sent by another Session',
      data: { 'data-message-sender-origin': 'session' },
    }))
    .with('cli', () => ({
      icon: Terminal,
      iconClassName: 'text-series-4',
      label: 'CLI',
      detail: 'Sent from the openwaggle CLI',
      data: { 'data-message-sender-origin': 'cli' },
    }))
    .with('cli-profile', ({ label }) => ({
      icon: Terminal,
      iconClassName: 'text-series-4',
      label: label ? `CLI · ${label}` : 'CLI profile',
      detail: label ? `Sent via CLI profile: ${label}` : 'Sent via a CLI profile',
      data: { 'data-message-sender-origin': 'cli-profile' },
    }))
    .with('mcp', () => ({
      icon: Plug,
      iconClassName: 'text-series-3',
      label: 'MCP',
      detail: 'Sent by an MCP client',
      data: { 'data-message-sender-origin': 'mcp' },
    }))
    .exhaustive()
}

/**
 * Resolves the origin chip for a non-desktop user message, or `null` for messages the user sent
 * directly from the desktop composer.
 */
export function resolveUserMessageOrigin(message: UIMessage) {
  const metadata = message.metadata
  if (!metadata) return null
  if (metadata.scheduledTask) return scheduledOrigin(metadata.scheduledTask)
  if (metadata.changeRequestWatch) return watchOrigin(metadata.changeRequestWatch)
  if (metadata.sender) return senderOrigin(metadata.sender)
  return null
}

/** Compact bordered origin chip with a subtle semantic icon tint (never shown for desktop user). */
export function UserMessageOriginChip({ origin }: { readonly origin: ResolvedUserMessageOrigin }) {
  const Icon = origin.icon
  return (
    <span
      className="inline-flex max-w-52 shrink-0 items-center gap-1 rounded-full border border-border-light bg-bg-tertiary px-2 py-0.5 text-xs font-medium text-text-secondary"
      title={origin.detail}
      {...origin.data}
    >
      <Icon aria-hidden="true" className={cn('size-3 shrink-0', origin.iconClassName)} />
      <span className="truncate">{origin.label}</span>
    </span>
  )
}
