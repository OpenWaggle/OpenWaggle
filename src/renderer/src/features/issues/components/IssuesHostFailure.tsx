import type { ChangeRequestFailure } from '@shared/types/change-request-driver'
import { useNavigate } from '@tanstack/react-router'
import { AlertTriangle } from 'lucide-react'
import { Button } from '@/shared/ui/Button'
import type { IssueHostFailure } from '../lib/issue-list-model'

const TIME_FORMAT = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' })

function requiresAuthFix(failure: ChangeRequestFailure) {
  const kind = failure.attention?.kind
  return (
    kind === 'not-signed-in' ||
    kind === 'cli-missing' ||
    kind === 'choose-provider' ||
    failure.code === 'not-authenticated' ||
    failure.code === 'cli-missing'
  )
}

export function IssuesHostFailureRow({
  entry,
  onRetry,
}: {
  readonly entry: Pick<IssueHostFailure, 'host' | 'failure'>
  readonly onRetry: () => void
}) {
  const navigate = useNavigate()
  const { failure, host } = entry

  if (failure.code === 'unsupported') {
    return (
      <p
        data-qa="issue-host-note"
        className="min-w-0 px-2.5 py-1.5 text-xs break-words text-text-tertiary"
      >
        <span className="font-medium text-text-secondary">{host}</span>: {failure.message}
      </p>
    )
  }

  const rateLimitSuffix =
    failure.code === 'rate-limited' && failure.retryAt !== undefined
      ? ` Try again after ${TIME_FORMAT.format(failure.retryAt)}.`
      : ''

  return (
    <div
      data-qa="issue-host-failure"
      className="mx-1 my-1 flex min-w-0 items-start gap-2 rounded-md border border-border-light bg-bg-secondary px-2.5 py-2 text-xs text-text-tertiary"
    >
      <AlertTriangle aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-warning" />
      <div className="flex min-w-0 flex-1 flex-col items-start gap-1">
        <p className="line-clamp-3 min-w-0 break-words" title={failure.message}>
          <span className="font-medium text-text-primary">{host}</span>
          <span>
            : {failure.message}
            {rateLimitSuffix}
          </span>
        </p>
        <Button
          variant="link"
          size="none"
          className="text-xs"
          onClick={() => {
            if (requiresAuthFix(failure)) {
              void navigate({ to: '/settings/$tab', params: { tab: 'connections' } })
              return
            }
            onRetry()
          }}
        >
          {requiresAuthFix(failure) ? 'Open Settings > Connections' : 'Retry'}
        </Button>
      </div>
    </div>
  )
}
