import type { IssueListQuery } from '@shared/types/issue-page'
import { Loader2 } from 'lucide-react'
import { useState } from 'react'
import { useIssueHostPage, useIssueLinkedSessions } from '@/queries/issue-page'
import { Button } from '@/shared/ui/Button'
import { issueKeyOf } from '../lib/issue-presentation'
import { IssueRow } from './IssueRow'
import { IssuesHostFailureRow } from './IssuesHostFailure'

export interface IssueRowFocusProps {
  readonly selected: string | null
  readonly tabStop: string | null
  readonly onOpen: (url: string) => void
  readonly onFocus: (url: string) => void
}

export interface IssueHostPageCursor {
  readonly host: string
  readonly tracker: string
  readonly cursor: string
  readonly named: boolean
}

function LoadedIssueHostPage({
  query,
  pageCursor,
  seenUrls,
  focus,
  onRetry,
}: {
  readonly query: IssueListQuery
  readonly pageCursor: IssueHostPageCursor
  readonly seenUrls: ReadonlySet<string>
  readonly focus: IssueRowFocusProps
  readonly onRetry: () => void
}) {
  const { host, tracker, cursor, named } = pageCursor
  const page = useIssueHostPage(query, host, tracker, cursor)
  const part = page.result?.hosts.find((entry) => entry.host === host && entry.tracker === tracker)
  const items =
    part?.outcome.ok === true
      ? part.outcome.value.items.filter((item) => !seenUrls.has(item.url))
      : []
  const keys = items.map(issueKeyOf)
  const linkedByKey = useIssueLinkedSessions(keys)

  if (page.result === null && page.error !== null) {
    return (
      <div className="px-2.5 py-2 text-xs text-text-tertiary">
        Could not load more from {host}.{' '}
        <Button variant="link" size="none" className="text-xs" onClick={onRetry}>
          Retry
        </Button>
      </div>
    )
  }

  if (page.result === null) {
    return (
      <output
        aria-live="polite"
        className="flex items-center gap-2 px-2.5 py-2 text-xs text-text-tertiary"
      >
        <Loader2 aria-hidden="true" className="size-3.5 animate-spin motion-reduce:animate-none" />
        Loading more{named ? ` from ${host}` : ''}…
      </output>
    )
  }

  if (part === undefined) return null
  if (!part.outcome.ok) {
    return <IssuesHostFailureRow entry={{ host, failure: part.outcome }} onRetry={onRetry} />
  }

  const nextCursor = part.outcome.value.nextCursor
  const nextSeen = new Set([...seenUrls, ...items.map((item) => item.url)])

  return (
    <>
      <ul>
        {items.map((row) => {
          const key = issueKeyOf(row)
          return (
            <li key={row.url}>
              <IssueRow
                row={row}
                selected={focus.selected === row.url}
                tabbable={focus.tabStop === row.url}
                linked={linkedByKey[key] ?? []}
                onOpen={focus.onOpen}
                onFocus={focus.onFocus}
              />
            </li>
          )
        })}
      </ul>
      {nextCursor === null ? null : (
        <IssuesHostMore
          query={query}
          pageCursor={{ host, tracker, cursor: nextCursor, named }}
          seenUrls={nextSeen}
          focus={focus}
          onRetry={onRetry}
        />
      )}
    </>
  )
}

export function IssuesHostMore({
  query,
  pageCursor,
  seenUrls,
  focus,
  onRetry,
}: {
  readonly query: IssueListQuery
  readonly pageCursor: IssueHostPageCursor
  readonly seenUrls: ReadonlySet<string>
  readonly focus: IssueRowFocusProps
  readonly onRetry: () => void
}) {
  const [expanded, setExpanded] = useState(false)

  if (expanded) {
    return (
      <LoadedIssueHostPage
        query={query}
        pageCursor={pageCursor}
        seenUrls={seenUrls}
        focus={focus}
        onRetry={onRetry}
      />
    )
  }

  return (
    <div className="px-2.5 py-2">
      <Button variant="secondary" size="xs" onClick={() => setExpanded(true)}>
        {pageCursor.named ? `Show more from ${pageCursor.host}` : 'Show more'}
      </Button>
    </div>
  )
}
