import type { IssueListView } from '@shared/types/issue-page'
import { useNavigate } from '@tanstack/react-router'
import {
  CircleAlert,
  CircleDot,
  type LucideIcon,
  PlugZap,
  SearchX,
  TriangleAlert,
} from 'lucide-react'
import type { ReactNode } from 'react'
import { useNow } from '@/shared/hooks/useNow'
import { formatRelativeTime } from '@/shared/lib/format'
import { ipcErrorMessage } from '@/shared/lib/ipc-error-message'
import { Button } from '@/shared/ui/Button'

export function IssueRowSkeletons({ rows }: { readonly rows: number }) {
  return (
    <ul aria-hidden="true" data-qa="issue-skeleton">
      {Array.from({ length: rows }, (_, index) => (
        <li key={index} className="flex gap-2.5 px-2.5 py-2">
          <span className="mt-0.75 size-3.5 shrink-0 rounded-full bg-bg-hover" />
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="h-5 w-3/4 animate-pulse rounded bg-bg-hover motion-reduce:animate-none" />
            <span className="h-4 w-1/2 animate-pulse rounded bg-bg-tertiary motion-reduce:animate-none" />
            <span className="h-4 w-1/3 animate-pulse rounded bg-bg-tertiary motion-reduce:animate-none" />
          </span>
        </li>
      ))}
    </ul>
  )
}

function IssueListMessage({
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

export function NoIssueHostConnected() {
  const navigate = useNavigate()
  return (
    <IssueListMessage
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
      Sign in with gh, glab or src, or save a token in Settings &gt; Connections, and issues from
      your connected hosts appear here.
    </IssueListMessage>
  )
}

const EMPTY_BY_VIEW: Readonly<Record<IssueListView, { title: string; body: string }>> = {
  assigned: {
    title: 'Nothing assigned to you',
    body: 'Issues assigned to you across your connected hosts appear here.',
  },
  authored: {
    title: 'No issues created by you',
    body: 'Issues you opened across your connected hosts appear here.',
  },
  involved: {
    title: 'No issues involve you',
    body: 'Issues you created, commented on, or were mentioned in appear here.',
  },
  all: {
    title: 'No issues found',
    body: 'Issues across your connected hosts and projects appear here.',
  },
}

export function NoIssuesToList({
  view,
  filtered,
  onClearFilters,
}: {
  readonly view: IssueListView
  readonly filtered: boolean
  readonly onClearFilters: () => void
}) {
  if (filtered) {
    return (
      <IssueListMessage
        icon={SearchX}
        title="Nothing matches these filters"
        action={
          <Button variant="secondary" size="sm" onClick={onClearFilters}>
            Clear filters
          </Button>
        }
      >
        Remove a filter or switch the state to see more issues.
      </IssueListMessage>
    )
  }
  return (
    <IssueListMessage icon={CircleDot} title={EMPTY_BY_VIEW[view].title}>
      {EMPTY_BY_VIEW[view].body}
    </IssueListMessage>
  )
}

export function IssueListReadError({
  error,
  onRetry,
}: {
  readonly error: unknown
  readonly onRetry: () => void
}) {
  return (
    <IssueListMessage
      icon={TriangleAlert}
      title="Issues could not be loaded"
      action={
        <Button variant="secondary" size="sm" onClick={onRetry}>
          Try again
        </Button>
      }
    >
      {ipcErrorMessage(error)}
    </IssueListMessage>
  )
}

export function StaleIssueListNotice({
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
