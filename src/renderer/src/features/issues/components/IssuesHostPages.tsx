import type { IssueListQuery } from '@shared/types/issue-page'
import { hashKey, useQueryClient } from '@tanstack/react-query'
import { Loader2 } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { useIssueHostPage, useIssueLinkedSessions } from '@/queries/issue-page'
import { issuePageKeys } from '@/queries/issue-page-keys'
import { Button } from '@/shared/ui/Button'
import { issueKeyOf } from '../lib/issue-presentation'
import { IssueRow } from './IssueRow'
import { IssuesHostFailureRow } from './IssuesHostFailure'
import { ISSUE_ROW_SELECTOR } from './issue-rows-focus'

export interface OpenedIssueHostPages {
  readonly has: (pageId: string) => boolean
  readonly open: (pageId: string) => void
}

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

function useFocusOpenedPage(loaded: boolean) {
  const frame = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const node = frame.current
    if (node === null) return
    const focused = document.activeElement
    if (focused !== null && focused !== document.body && focused !== node) return
    const first = loaded ? node.querySelector<HTMLElement>(`${ISSUE_ROW_SELECTOR}, button`) : null
    ;(first ?? node).focus()
  }, [loaded])
  return frame
}

function LoadedIssueHostPageBody({
  query,
  pageCursor,
  seenUrls,
  focus,
  pages,
  page,
  onRetryPage,
}: {
  readonly query: IssueListQuery
  readonly pageCursor: IssueHostPageCursor
  readonly seenUrls: ReadonlySet<string>
  readonly focus: IssueRowFocusProps
  readonly pages: OpenedIssueHostPages
  readonly page: ReturnType<typeof useIssueHostPage>
  readonly onRetryPage: () => void
}) {
  const { host, tracker, named } = pageCursor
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
        <Button variant="link" size="none" className="text-xs" onClick={onRetryPage}>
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
    return <IssuesHostFailureRow entry={{ host, failure: part.outcome }} onRetry={onRetryPage} />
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
          key={hashKey(issuePageKeys.hostPage(query, host, tracker, nextCursor))}
          query={query}
          pageCursor={{ host, tracker, cursor: nextCursor, named }}
          seenUrls={nextSeen}
          focus={focus}
          pages={pages}
        />
      )}
    </>
  )
}

function LoadedIssueHostPage({
  query,
  pageCursor,
  seenUrls,
  focus,
  pages,
}: {
  readonly query: IssueListQuery
  readonly pageCursor: IssueHostPageCursor
  readonly seenUrls: ReadonlySet<string>
  readonly focus: IssueRowFocusProps
  readonly pages: OpenedIssueHostPages
}) {
  const { host, tracker, cursor } = pageCursor
  const queryClient = useQueryClient()
  const page = useIssueHostPage(query, host, tracker, cursor)
  const frame = useFocusOpenedPage(page.result !== null || page.error !== null)
  const retryPage = () => {
    void queryClient.invalidateQueries({
      queryKey: issuePageKeys.hostPage(query, host, tracker, cursor),
    })
    void page.refetch()
  }

  return (
    <div ref={frame} tabIndex={-1} className="focus:outline-none">
      <LoadedIssueHostPageBody
        query={query}
        pageCursor={pageCursor}
        seenUrls={seenUrls}
        focus={focus}
        pages={pages}
        page={page}
        onRetryPage={retryPage}
      />
    </div>
  )
}

export function IssuesHostMore({
  query,
  pageCursor,
  seenUrls,
  focus,
  pages,
}: {
  readonly query: IssueListQuery
  readonly pageCursor: IssueHostPageCursor
  readonly seenUrls: ReadonlySet<string>
  readonly focus: IssueRowFocusProps
  readonly pages: OpenedIssueHostPages
}) {
  const pageId = hashKey(
    issuePageKeys.hostPage(query, pageCursor.host, pageCursor.tracker, pageCursor.cursor),
  )

  if (pages.has(pageId)) {
    return (
      <LoadedIssueHostPage
        query={query}
        pageCursor={pageCursor}
        seenUrls={seenUrls}
        focus={focus}
        pages={pages}
      />
    )
  }

  return (
    <div className="px-2.5 py-2">
      <Button variant="secondary" size="xs" onClick={() => pages.open(pageId)}>
        {pageCursor.named ? `Show more from ${pageCursor.host}` : 'Show more'}
      </Button>
    </div>
  )
}
