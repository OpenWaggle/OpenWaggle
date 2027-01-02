import type {
  ChangeRequestListQuery,
  ChangeRequestPageList,
} from '@shared/types/change-request-page'
import { hashKey, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { useChangeRequestHostPage } from '@/queries/change-request-page'
import { changeRequestPageKeys } from '@/queries/change-request-page-keys'
import { Button } from '@/shared/ui/Button'
import { useRowsLinkedSessions } from '../hooks/useRowsLinkedSessions'
import { groupOf } from '../lib/pull-request-list-model'
import { usePullRequestsViewStore } from '../state/pull-requests-view-store'
import { rowKeys, rowUrls, type SyncedCopiesByUrl } from '../lib/pull-request-synced-rows'
import { PullRequestHostFailureRow } from './PullRequestHostFailure'
import { PullRequestRowSkeletons } from './PullRequestsListStates'
import { PULL_REQUEST_ROW_SELECTOR, PullRequestRow } from './PullRequestRow'
import type { PullRequestRowsFocus } from './pull-request-rows-focus'

/**
 * The later pages the list shows, by `hostPageId`. The list keeps them, not each button, so a
 * group that mounts again (after a tab switch) shows its pages again, and the list knows which
 * cached pages are on screen.
 */
export interface OpenedHostPages {
  readonly has: (id: string) => boolean
  readonly open: (id: string) => void
}

/** A later page's id: its query key, hashed as React Query hashes it. */
export function hostPageId(query: ChangeRequestListQuery, host: string, cursor: string) {
  return hashKey(changeRequestPageKeys.hostPage(query, host, cursor))
}

/** Rows a page of one host shows while it is read. */
const PAGE_SKELETON_ROWS = 3

/**
 * What the list shows above a later page: the addresses of every group's first page and this
 * group's earlier pages, and the synced requests the first pages hold. A request shows once, so a
 * row the host moved between pages, or one another group shows, is left out, and a later page's
 * copy of a synced request joins its row.
 */
export interface ShownAbove {
  readonly urls: ReadonlySet<string>
  readonly copies: SyncedCopiesByUrl
}

interface HostPagesInput {
  readonly query: ChangeRequestListQuery
  readonly host: string
  readonly cursor: string
  /** Names the host on the button when the group lists more than one. */
  readonly named: boolean
  readonly focus: PullRequestRowsFocus
  readonly pages: OpenedHostPages
  readonly above: ShownAbove
}

/**
 * Where focus goes once a page opened from its "Show more", whose button is gone: the page while it
 * is read, then its first row (or its first control, when every row shows above). Focus the person
 * moved elsewhere meanwhile stays where it is.
 */
function useFocusOpenedPage(takeFocus: boolean, loaded: boolean) {
  const frame = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const node = frame.current
    if (!takeFocus || node === null) return
    const focused = document.activeElement
    if (focused !== null && focused !== document.body && focused !== node) return
    const first = loaded
      ? node.querySelector<HTMLElement>(`${PULL_REQUEST_ROW_SELECTOR}, button`)
      : null
    ;(first ?? node).focus()
  }, [takeFocus, loaded])
  return frame
}

/** One host's next page, read when shown, then its own "Show more" when it has another. */
function HostPage({ takeFocus, ...input }: HostPagesInput & { readonly takeFocus: boolean }) {
  const { query, host, cursor } = input
  const page = useChangeRequestHostPage(query, host, cursor)
  const frame = useFocusOpenedPage(takeFocus, page.result !== null || Boolean(page.error))
  return (
    <div ref={frame} tabIndex={-1} className="focus:outline-none">
      <HostPageBody {...input} page={page} />
    </div>
  )
}

function HostPageBody({
  page,
  ...input
}: HostPagesInput & { readonly page: ReturnType<typeof useChangeRequestHostPage> }) {
  const { query, host, cursor } = input
  const queryClient = useQueryClient()
  const retry = () => {
    void queryClient.invalidateQueries({
      queryKey: changeRequestPageKeys.hostPage(query, host, cursor),
    })
  }
  if (page.result === null && !page.error) {
    return <PullRequestRowSkeletons rows={PAGE_SKELETON_ROWS} />
  }
  if (page.result === null) {
    return (
      <PullRequestHostFailureRow
        entry={{
          host,
          failure: { ok: false, code: 'unknown', message: 'The next rows could not be read.' },
        }}
        onRetry={retry}
      />
    )
  }
  return <HostPageRows {...input} list={page.result} onRetry={retry} />
}

/** A host page's rows, with the Sessions that link them, then the next page's button. */
function HostPageRows({
  list,
  onRetry,
  ...input
}: HostPagesInput & { readonly list: ChangeRequestPageList; readonly onRetry: () => void }) {
  const { query, host, named, focus, pages, above } = input
  const search = usePullRequestsViewStore((state) => state.search)
  const group = groupOf(query.view, list, above.urls, above.copies, search)
  const linkedOf = useRowsLinkedSessions(group.rows)
  const keys = rowKeys(group.rows)
  const next = group.more[0]
  const shown: ShownAbove = {
    urls: new Set([...above.urls, ...group.rows.flatMap(rowUrls)]),
    copies: above.copies,
  }
  return (
    <>
      <ul>
        {group.rows.map((row, index) => (
          <li key={keys[index] ?? row.url}>
            <PullRequestRow row={row} {...focus.rowProps(rowUrls(row))} linked={linkedOf(row)} />
          </li>
        ))}
      </ul>
      {group.failures.map((failure) => (
        <PullRequestHostFailureRow key={failure.host} entry={failure} onRetry={onRetry} />
      ))}
      {next === undefined ? null : (
        <PullRequestHostMore
          query={query}
          host={host}
          cursor={next.cursor}
          named={named}
          focus={focus}
          pages={pages}
          above={shown}
        />
      )}
    </>
  )
}

/**
 * "Show more" for one host of a group: the host's next page joins the list below the rows already
 * shown, and the page after it gets its own button. Each page is its own read, kept while the list
 * shows it, so the Host's change events read every page shown again.
 */
export function PullRequestHostMore(input: HostPagesInput) {
  const id = hostPageId(input.query, input.host, input.cursor)
  // Set by this button's press, so a page shown again after a tab switch takes no focus.
  const [pressed, setPressed] = useState(false)
  if (input.pages.has(id)) return <HostPage {...input} takeFocus={pressed} />
  return (
    <Button
      variant="ghost"
      size="xs"
      fullWidth
      align="start"
      className="mt-0.5 px-2.5 py-1.5 text-text-tertiary"
      onClick={() => {
        setPressed(true)
        input.pages.open(id)
      }}
    >
      {input.named ? `Show more from ${input.host}` : 'Show more'}
    </Button>
  )
}
