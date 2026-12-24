import { match } from '@openwaggle/ts-match'
import type { ChangeRequestFailure } from '@shared/types/change-request-driver'
import { SourceControlAttentionNotice } from '@/features/session-summary/components'
import { CHANGE_REQUEST_READ_STALE_MS } from '@/queries/change-request-reads'
import { Button } from '@/shared/ui/Button'
import { rateLimitEndsAt, retryTime } from '../model/change-request-time'
import {
  type InspectorContext,
  providerName,
  requestNoun,
  useOpenProviderLink,
} from './inspector-links'

/** The data that failed, as a sentence names it ("cannot read the checks"). */
export type ReadSubject = 'checks' | 'conversation' | 'commits' | 'details' | 'log'

/** The setup notice's label for each subject. */
const ATTENTION_LABEL: Readonly<Record<ReadSubject, string>> = {
  checks: 'Checks setup',
  conversation: 'Conversation setup',
  commits: 'Commits setup',
  details: 'Change request setup',
  log: 'Check log setup',
}

function failureSentence(
  failure: ChangeRequestFailure,
  subject: ReadSubject,
  site: string,
  noun: string,
  /** The host's time to try again has come: the sentence must not name a time already past. */
  limitEnded: boolean,
) {
  return match(failure.code)
    .with(
      'not-authenticated',
      () => `OpenWaggle is not signed in to ${site}, so it cannot read the ${subject}.`,
    )
    .with(
      'not-found',
      () => `${site} did not find this ${noun}, or the account OpenWaggle uses cannot see it.`,
    )
    .with('rate-limited', () => {
      if (failure.retryAt === undefined) {
        return `${site} is limiting how often OpenWaggle reads and has not said for how long.`
      }
      return limitEnded
        ? `${site} was limiting how often OpenWaggle reads. You can try again now.`
        : `${site} is limiting how often OpenWaggle reads. Try again after ${retryTime(failure.retryAt)}.`
    })
    .with(
      'unsupported',
      () => `OpenWaggle cannot read the ${subject} of a ${noun} on this host yet.`,
    )
    .with(
      'forbidden',
      () => `The account OpenWaggle uses cannot read the ${subject} of this ${noun}.`,
    )
    .otherwise(() => `Could not read the ${subject}.`)
}

/** The host's own words add something only where the sentence above is generic. */
function showsHostMessage(failure: ChangeRequestFailure) {
  return !['not-authenticated', 'not-found', 'rate-limited', 'unsupported', 'forbidden'].includes(
    failure.code,
  )
}

/** Try again: never for a host OpenWaggle cannot read, and for a rate limit once it ends. */
function offersRetry(failure: ChangeRequestFailure, readAt: number, now: number) {
  if (failure.code === 'unsupported') return false
  if (failure.code !== 'rate-limited') return true
  return now >= rateLimitEndsAt(failure, readAt, CHANGE_REQUEST_READ_STALE_MS)
}

export function ChangeRequestReadFailure({
  failure,
  subject,
  url,
  context,
  readAt,
  now,
  onRetry,
}: {
  readonly failure: ChangeRequestFailure
  readonly subject: ReadSubject
  readonly url: string
  readonly context: InspectorContext
  /** When the failure arrived, and the tab's clock: a rate limit offers Try again once it ends. */
  readonly readAt: number
  readonly now: number
  readonly onRetry: () => void
}) {
  const open = useOpenProviderLink(context.ownerKey)
  const site = providerName(context.provider, url)
  if (failure.attention) {
    return (
      <div className="p-4">
        <SourceControlAttentionNotice
          label={ATTENTION_LABEL[subject]}
          attention={failure.attention}
          terminal={context.terminal}
          websiteUrl={url}
          onRecheck={context.onRecheck}
        />
      </div>
    )
  }
  const retryable = offersRetry(failure, readAt, now)
  return (
    <div className="space-y-3 px-4 py-3 text-sm">
      <div role="alert" className="space-y-1">
        <p className="text-text-primary">
          {failureSentence(failure, subject, site, requestNoun(context.provider), retryable)}
        </p>
        {showsHostMessage(failure) && failure.message.length > 0 ? (
          <p className="break-words text-xs text-text-tertiary">{failure.message}</p>
        ) : null}
      </div>
      <div className="flex flex-wrap gap-2">
        {retryable ? (
          <Button variant="secondary" onClick={onRetry}>
            Try again
          </Button>
        ) : null}
        <Button variant="secondary" onClick={() => open(url)}>
          Read on {site}
        </Button>
      </div>
    </div>
  )
}
