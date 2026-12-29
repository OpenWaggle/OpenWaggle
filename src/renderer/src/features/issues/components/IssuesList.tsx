import { hashKey } from '@tanstack/react-query'
import { useState } from 'react'
import { useIssueLinkedSessions } from '@/queries/issue-page'
import { useReadIssueHostPageUrls } from '@/queries/issue-page-cache'
import { issuePageKeys } from '@/queries/issue-page-keys'
import type { useIssuesListQuery } from '../hooks/useIssuesListQuery'
import { hasIssueFilters } from '../lib/issue-filters'
import { collectIssueListContent } from '../lib/issue-list-model'
import { issueKeyOf } from '../lib/issue-presentation'
import { useIssuesViewStore } from '../state/issues-view-store'
import { IssueRow } from './IssueRow'
import { IssuesHostFailureRow } from './IssuesHostFailure'
import { IssuesHostMore, type OpenedIssueHostPages } from './IssuesHostPages'
import {
  IssueListReadError,
  IssueRowSkeletons,
  NoIssueHostConnected,
  NoIssuesToList,
  StaleIssueListNotice,
} from './IssuesListStates'
import { moveBetweenIssueRows } from './issue-rows-focus'

const FIRST_READ_SKELETON_ROWS = 6

export type IssuesListData = ReturnType<typeof useIssuesListQuery>

export function IssuesList({
  list,
  selected,
  panelId,
  tabId,
  onOpen,
}: {
  readonly list: IssuesListData
  readonly selected: string | null
  readonly panelId: string
  readonly tabId: string
  readonly onOpen: (url: string) => void
}) {
  const clearFilters = useIssuesViewStore((state) => state.clearFilters)
  const [focused, setFocused] = useState<string | null>(null)
  const [openedPageIds, setOpenedPageIds] = useState<ReadonlySet<string>>(() => new Set())
  const pages: OpenedIssueHostPages = {
    has: (pageId) => openedPageIds.has(pageId),
    open: (pageId) => setOpenedPageIds((prev) => new Set([...prev, pageId])),
  }
  const filtered = hasIssueFilters(list.choice)
  const content = collectIssueListContent({
    result: list.result,
    loading: list.loading,
    error: list.error,
  })
  const { rows, more: initialMore } = content.kind === 'rows' ? content : { rows: [], more: [] }
  const failures = content.kind === 'empty' || content.kind === 'rows' ? content.failures : []
  const rowKeys = rows.map(issueKeyOf)
  const linkedByKey = useIssueLinkedSessions(rowKeys)
  const rowUrls = rows.map((row) => row.url)
  const seenUrls = new Set(rowUrls)
  const laterPageUrls = useReadIssueHostPageUrls(list.query, initialMore, pages.has)
  const shownUrls = new Set([...rowUrls, ...laterPageUrls])
  const tabStop =
    [focused, selected].find((url) => url !== null && shownUrls.has(url)) ?? rowUrls[0] ?? null
  const showStale = list.result !== null && Boolean(list.error) && list.readAt > 0
  const retry = () => {
    void list.refetch()
  }

  return (
    <div
      id={panelId}
      role="tabpanel"
      aria-labelledby={tabId}
      aria-busy={content.kind === 'loading'}
      onKeyDown={moveBetweenIssueRows}
      className="@container/issue-list min-h-0 flex-1 overflow-y-auto overscroll-contain px-1.5 pb-3"
    >
      {content.kind === 'loading' ? <IssueRowSkeletons rows={FIRST_READ_SKELETON_ROWS} /> : null}
      {content.kind === 'error' ? <IssueListReadError error={list.error} onRetry={retry} /> : null}
      {content.kind === 'no-host' ? <NoIssueHostConnected /> : null}
      {showStale ? <StaleIssueListNotice readAt={list.readAt} onRetry={retry} /> : null}
      {failures.map((failure) => (
        <IssuesHostFailureRow
          key={`${failure.tracker}:${failure.host}`}
          entry={failure}
          onRetry={retry}
        />
      ))}
      {content.kind === 'empty' ? (
        <NoIssuesToList view={list.view} filtered={filtered} onClearFilters={clearFilters} />
      ) : null}
      {content.kind === 'rows' ? (
        <>
          <ul>
            {rows.map((row) => {
              const key = issueKeyOf(row)
              return (
                <li key={row.url}>
                  <IssueRow
                    row={row}
                    selected={selected === row.url}
                    tabbable={tabStop === row.url}
                    linked={linkedByKey[key] ?? []}
                    onOpen={onOpen}
                    onFocus={setFocused}
                  />
                </li>
              )
            })}
          </ul>
          {content.more.map((more) => (
            <IssuesHostMore
              key={hashKey(
                issuePageKeys.hostPage(list.query, more.host, more.tracker, more.cursor),
              )}
              query={list.query}
              pageCursor={{
                host: more.host,
                tracker: more.tracker,
                cursor: more.cursor,
                named: content.more.length > 1,
              }}
              seenUrls={seenUrls}
              focus={{ selected, tabStop, onOpen, onFocus: setFocused }}
              pages={pages}
            />
          ))}
        </>
      ) : null}
    </div>
  )
}
