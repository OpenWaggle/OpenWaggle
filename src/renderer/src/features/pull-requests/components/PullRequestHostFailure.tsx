import type { ChangeRequestFailure } from '@shared/types/change-request-driver'
import { useNavigate } from '@tanstack/react-router'
import { CircleAlert } from 'lucide-react'
import { Button } from '@/shared/ui/Button'
import type { PullRequestHostFailure } from '../lib/pull-request-list-model'

const CLOCK = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' })

/** A failure the person fixes in Settings > Connections: a missing sign-in or command line tool. */
function needsConnection(failure: ChangeRequestFailure) {
  const kind = failure.attention?.kind
  if (kind === 'not-signed-in' || kind === 'cli-missing' || kind === 'choose-provider') return true
  return failure.code === 'not-authenticated' || failure.code === 'cli-missing'
}

/**
 * A host that cannot answer the view (a host listed through projects asked what waits on the
 * person's review): one quiet line with no mark and nothing to press, since it is no failure and
 * nothing would change the answer.
 */
function HostCannotAnswer({ host, message }: { readonly host: string; readonly message: string }) {
  return (
    <p
      data-qa="pull-request-host-note"
      className="min-w-0 px-2.5 py-1.5 text-xs break-words text-text-tertiary"
    >
      <span className="text-text-secondary">{host}</span>: {message}
    </p>
  )
}

/**
 * One host that could not be read, as one quiet row beside the hosts that answered: its name, the
 * reason it gave, and what to do. A missing sign-in leads to Settings > Connections; anything else
 * reads again, and a rate limit says when the host takes calls again.
 */
export function PullRequestHostFailureRow({
  entry,
  onRetry,
}: {
  readonly entry: Pick<PullRequestHostFailure, 'host' | 'failure'>
  readonly onRetry: () => void
}) {
  const navigate = useNavigate()
  const { failure } = entry
  if (failure.code === 'unsupported') {
    return <HostCannotAnswer host={entry.host} message={failure.message} />
  }
  const retryAt = failure.code === 'rate-limited' && failure.retryAt !== undefined
  return (
    <div
      data-qa="pull-request-host-failure"
      className="flex min-w-0 items-start gap-2.5 rounded-md px-2.5 py-2 text-xs text-text-tertiary"
    >
      <CircleAlert aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
      <div className="flex min-w-0 flex-1 flex-col items-start gap-1">
        <p className="line-clamp-3 min-w-0 break-words" title={failure.message}>
          <span className="font-medium text-text-secondary">{entry.host}</span>
          <span>: {failure.message}</span>
          {retryAt ? <span> Try again after {CLOCK.format(failure.retryAt)}.</span> : null}
        </p>
        {needsConnection(failure) ? (
          <Button
            variant="link"
            size="none"
            className="text-xs"
            onClick={() => void navigate({ to: '/settings/$tab', params: { tab: 'connections' } })}
          >
            Open Settings &gt; Connections
          </Button>
        ) : (
          <Button variant="link" size="none" className="text-xs" onClick={onRetry}>
            Retry
          </Button>
        )}
      </div>
    </div>
  )
}
