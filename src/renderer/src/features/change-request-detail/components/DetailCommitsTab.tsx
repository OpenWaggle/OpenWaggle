import type {
  ChangeRequestChecksState,
  ChangeRequestCommit,
} from '@shared/types/change-request-hosted'
import { useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, CircleDashed, type Circle, XCircle } from 'lucide-react'
import { useState } from 'react'
import {
  ChangeRequestReadFailure,
  CopyButton,
  type InspectorContext,
  ProviderLinkButton,
  providerName,
  TabReading,
} from '@/features/change-request-inspector/components'
import { useChangeRequestCommits } from '@/queries/change-request-page-sections'
import { changeRequestPageKeys } from '@/queries/change-request-page-keys'
import { useNow } from '@/shared/hooks/useNow'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import { commitUrl } from '../model/commit-url'
import { Initial, RelativeTime } from './detail-parts'

const SHORT_SHA = 7

const CHECKS: Readonly<
  Record<
    ChangeRequestChecksState,
    { readonly Icon: typeof Circle; readonly tone: string; readonly words: string } | null
  >
> = {
  passing: { Icon: CheckCircle2, tone: 'text-success', words: 'Checks passed' },
  failing: { Icon: XCircle, tone: 'text-error', words: 'Checks failed' },
  pending: { Icon: CircleDashed, tone: 'text-warning', words: 'Checks running' },
  none: null,
  unknown: null,
}

function CommitChecks({ state }: { readonly state: ChangeRequestChecksState }) {
  const shown = CHECKS[state]
  // Every row keeps the mark's width, so the headlines line up whether or not checks ran.
  if (shown === null) return <span className="size-3.5 shrink-0" aria-hidden="true" />
  return (
    <shown.Icon
      role="img"
      aria-label={shown.words}
      className={cn('size-3.5 shrink-0', shown.tone)}
    />
  )
}

function CommitRow({
  commit,
  requestUrl,
  context,
  now,
}: {
  readonly commit: ChangeRequestCommit
  readonly requestUrl: string
  readonly context: InspectorContext
  readonly now: number
}) {
  const who = commit.author?.login ?? commit.authorName ?? 'Unknown author'
  const short = commit.oid.slice(0, SHORT_SHA)
  const link = commitUrl(requestUrl, context.provider, commit.oid)
  return (
    <li className="flex min-h-10 min-w-0 items-center gap-2 px-4 py-1.5 hover:bg-bg-hover">
      <CommitChecks state={commit.checksState} />
      <div className="min-w-0 flex-1">
        {/* A narrow panel (the list beside a 1024px window) gives the title two lines. */}
        <p
          className="truncate text-sm text-text-primary @max-xl:line-clamp-2 @max-xl:whitespace-normal @max-xl:break-words"
          title={commit.headline}
        >
          {commit.headline}
        </p>
        <p className="flex min-w-0 items-center gap-1.5 text-xs text-text-tertiary">
          <Initial login={who} />
          <span className="min-w-0 truncate" title={who}>
            {who}
          </span>
          <span aria-hidden="true">·</span>
          <RelativeTime iso={commit.authoredAt} now={now} className="shrink-0" />
        </p>
      </div>
      <span className="flex shrink-0 items-center">
        <code className="font-mono text-xs text-text-tertiary" title={commit.oid}>
          {short}
        </code>
        <CopyButton text={commit.oid} label={`Copy the commit SHA ${short}`} />
        {link === null ? null : (
          <ProviderLinkButton
            ownerKey={context.ownerKey}
            url={link}
            label={`Open commit ${short} on ${providerName(context.provider, requestUrl)}`}
          />
        )}
      </span>
    </li>
  )
}

/** One page of commits; the last page read offers the next. */
function CommitPage({
  url,
  cursor,
  context,
  onPage,
}: {
  readonly url: string
  readonly cursor: string | null
  readonly context: InspectorContext
  /** Reads the next page; null on a page that is not the last one read. */
  readonly onPage: ((nextCursor: string) => void) | null
}) {
  const { outcome, readAt } = useChangeRequestCommits(url, cursor)
  const queryClient = useQueryClient()
  const now = useNow()
  if (outcome === null) return <TabReading>Reading commits…</TabReading>
  if (!outcome.ok) {
    return (
      <ChangeRequestReadFailure
        failure={outcome}
        subject="commits"
        url={url}
        context={context}
        readAt={readAt}
        now={now}
        onRetry={() =>
          void queryClient.invalidateQueries({
            queryKey: changeRequestPageKeys.section(url, 'commits', { section: 'commits', cursor }),
          })
        }
      />
    )
  }
  const { commits, nextCursor } = outcome.value
  return (
    <>
      <ol className="divide-y divide-border">
        {commits.map((commit) => (
          <CommitRow
            key={commit.oid}
            commit={commit}
            requestUrl={url}
            context={context}
            now={now}
          />
        ))}
      </ol>
      {nextCursor === null || onPage === null ? null : (
        <div className="px-4 py-2">
          <Button variant="secondary" size="sm" onClick={() => onPage(nextCursor)}>
            Load more commits
          </Button>
        </div>
      )}
    </>
  )
}

/**
 * The request's commits, oldest first, each with its checks, its author and time, and its short
 * SHA to copy. Pages load one after another at the end of the list.
 */
export function DetailCommitsTab({
  url,
  context,
}: {
  readonly url: string
  readonly context: InspectorContext
}) {
  const [cursors, setCursors] = useState<readonly (string | null)[]>([null])
  const { outcome } = useChangeRequestCommits(url, null)
  const total = outcome?.ok === true ? outcome.value.totalCount : null
  return (
    <div className="pb-3">
      <p className="flex min-h-8 items-center px-4 text-xs text-text-tertiary">
        {total === null
          ? 'Oldest first'
          : `${total.toLocaleString()} ${total === 1 ? 'commit' : 'commits'}, oldest first`}
      </p>
      {cursors.map((cursor, index) => (
        <CommitPage
          key={cursor ?? 'first'}
          url={url}
          cursor={cursor}
          context={context}
          onPage={
            index === cursors.length - 1
              ? (nextCursor) => setCursors([...cursors, nextCursor])
              : null
          }
        />
      ))}
    </div>
  )
}
