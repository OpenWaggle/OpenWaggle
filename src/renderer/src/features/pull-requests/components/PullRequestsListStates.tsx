import { useNavigate } from '@tanstack/react-router'
import {
  CircleAlert,
  GitPullRequest,
  type LucideIcon,
  PlugZap,
  RefreshCw,
  SearchX,
  TriangleAlert,
} from 'lucide-react'
import type { ReactNode } from 'react'
import { useNow } from '@/shared/hooks/useNow'
import { formatRelativeTime } from '@/shared/lib/format'
import { ipcErrorMessage } from '@/shared/lib/ipc-error-message'
import { Button } from '@/shared/ui/Button'
import type { PullRequestListTab } from '../lib/pull-request-list-model'

/** Placeholders a first read shows: as tall as the rows that replace them, so nothing jumps. */
export function PullRequestRowSkeletons({ rows }: { readonly rows: number }) {
  return (
    <ul aria-hidden="true" data-qa="pull-request-skeleton">
      {Array.from({ length: rows }, (_, index) => (
        <li key={index} className="flex gap-2.5 px-2.5 py-2">
          <span className="mt-0.75 size-3.5 shrink-0 rounded-full bg-bg-hover" />
          {/* A one-line title, the repository line and the facts line, as a row draws them. */}
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="h-5 w-3/4 rounded bg-bg-hover" />
            <span className="h-4 w-1/2 rounded bg-bg-tertiary" />
            <span className="h-4 w-1/3 rounded bg-bg-tertiary" />
          </span>
        </li>
      ))}
    </ul>
  )
}

function ListMessage({
  icon: Icon,
  title,
  children,
  action,
}: {
  readonly icon: LucideIcon
  readonly title: string
  readonly children: ReactNode
  readonly action?: ReactNode
}) {
  return (
    <div className="flex flex-col items-center gap-2 px-6 py-12 text-center">
      <Icon aria-hidden="true" className="size-6 text-text-tertiary" />
      <p className="text-sm font-medium text-text-primary">{title}</p>
      <p className="max-w-xs text-xs text-text-tertiary">{children}</p>
      {action === undefined ? null : <div className="mt-2">{action}</div>}
    </div>
  )
}

/** No Source control host is connected: the way to connect one. */
export function NoHostConnected() {
  const navigate = useNavigate()
  return (
    <ListMessage
      icon={PlugZap}
      title="No source control host connected"
      action={
        <Button
          variant="secondary"
          size="sm"
          onClick={() => void navigate({ to: '/settings/$tab', params: { tab: 'connections' } })}
        >
          Open Connections
        </Button>
      }
    >
      Sign in with gh, glab or src, or save a token in Settings &gt; Connections, and the requests
      that involve you appear here.
    </ListMessage>
  )
}

const NOTHING: Readonly<Record<PullRequestListTab, { title: string; body: string }>> = {
  all: {
    title: 'Nothing open involves you',
    body: 'Open requests you wrote, or that wait on your review, appear here.',
  },
  'review-requested': {
    title: 'Nothing waits on your review',
    body: 'Requests whose authors ask for your review appear here.',
  },
  mine: {
    title: 'You have nothing open',
    body: 'Open requests you wrote or are assigned to appear here.',
  },
}

/** The hosts answered and the tab holds nothing: because of the filters, or because nothing is open. */
export function NothingToList({
  tab,
  filtered,
  onClearFilters,
}: {
  readonly tab: PullRequestListTab
  readonly filtered: boolean
  readonly onClearFilters: () => void
}) {
  if (filtered) {
    return (
      <ListMessage
        icon={SearchX}
        title="Nothing matches your search or filters"
        action={
          <Button variant="secondary" size="sm" onClick={onClearFilters}>
            Clear filters
          </Button>
        }
      >
        Change the search or remove a filter to see more.
      </ListMessage>
    )
  }
  return (
    <ListMessage icon={GitPullRequest} title={NOTHING[tab].title}>
      {NOTHING[tab].body}
    </ListMessage>
  )
}

/** The Host could not be asked at all; one host failing is a row of its own instead. */
export function ListReadError({
  error,
  onRetry,
}: {
  readonly error: unknown
  readonly onRetry: () => void
}) {
  return (
    <ListMessage
      icon={TriangleAlert}
      title="The list could not be read"
      action={
        <Button variant="secondary" size="sm" onClick={onRetry}>
          Try again
        </Button>
      }
    >
      {ipcErrorMessage(error)}
    </ListMessage>
  )
}

/**
 * Subtle, non-jumping footer strip pinned below the scroll area while painting a last-known
 * snapshot and refreshing in the background, so cached rows are never presented as fresh and rows
 * never shift vertically when live data settles.
 */
export function RefreshingListNotice({ readAt }: { readonly readAt: number }) {
  const now = useNow()
  return (
    <div
      role="status"
      data-qa="pull-request-refreshing-notice"
      className="flex min-w-0 shrink-0 items-center gap-2 border-t border-border bg-bg px-3 py-1.5 text-xs text-text-tertiary"
    >
      <RefreshCw
        aria-hidden="true"
        className="size-3 shrink-0 animate-spin motion-reduce:animate-none"
      />
      <span className="min-w-0 truncate">
        {readAt > 0 ? `Refreshing… · Updated ${formatRelativeTime(readAt, now)}` : 'Refreshing…'}
      </span>
    </div>
  )
}

/**
 * Subtle, non-jumping per-host loading row while faster hosts have already painted and one or more
 * slower hosts are still answering.
 */
export function HostLoadingNotice({ hosts }: { readonly hosts: readonly string[] }) {
  if (hosts.length === 0) return null
  return (
    <div
      role="status"
      data-qa="pull-request-host-loading"
      className="flex min-w-0 items-center gap-2 px-2.5 py-1.5 text-xs text-text-tertiary"
    >
      <RefreshCw
        aria-hidden="true"
        className="size-3 shrink-0 animate-spin motion-reduce:animate-none"
      />
      <span className="min-w-0 truncate">Loading {hosts.join(', ')}…</span>
    </div>
  )
}

/**
 * A read again that failed after the list had rows: one quiet line where the list's other notices
 * go, saying how old the rows shown are, with Retry.
 */
export function StaleListNotice({
  readAt,
  onRetry,
}: {
  readonly readAt: number
  readonly onRetry: () => void
}) {
  const now = useNow()
  return (
    <div
      role="status"
      className="flex min-w-0 items-start gap-2.5 rounded-md px-2.5 py-2 text-xs text-text-tertiary"
    >
      <CircleAlert aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
      <p className="min-w-0 flex-1">
        Could not refresh. Showing what was read {formatRelativeTime(readAt, now)}.{' '}
        <Button variant="link" size="none" className="text-xs" onClick={onRetry}>
          Retry
        </Button>
      </p>
    </div>
  )
}
