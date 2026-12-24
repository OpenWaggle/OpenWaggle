import type {
  ChangeRequestListQuery,
  ChangeRequestPageList,
} from '@shared/types/change-request-page'
import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useChangeRequestHostPage } from '@/queries/change-request-page'
import { changeRequestPageKeys } from '@/queries/change-request-page-keys'
import { Button } from '@/shared/ui/Button'
import { useRowsLinkedSessions } from '../hooks/useRowsLinkedSessions'
import { groupOf } from '../lib/pull-request-list-model'
import { PullRequestHostFailureRow } from './PullRequestHostFailure'
import { PullRequestRowSkeletons } from './PullRequestsListStates'
import { PullRequestRow } from './PullRequestRow'
import type { PullRequestRowsFocus } from './pull-request-rows-focus'

/** Rows a page of one host shows while it is read. */
const PAGE_SKELETON_ROWS = 3

interface HostPagesInput {
  readonly query: ChangeRequestListQuery
  readonly host: string
  readonly cursor: string
  /** Names the host on the button when the group lists more than one. */
  readonly named: boolean
  readonly focus: PullRequestRowsFocus
}

/** One host's next page, read when shown, then its own "Show more" when it has another. */
function HostPage(input: HostPagesInput) {
  const { query, host, cursor } = input
  const page = useChangeRequestHostPage(query, host, cursor)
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
  const { query, host, named, focus } = input
  const group = groupOf(query.view, list)
  const linkedOf = useRowsLinkedSessions(group.rows.map((row) => row.url))
  const next = group.more[0]
  return (
    <>
      <ul>
        {group.rows.map((row) => (
          <li key={row.url}>
            <PullRequestRow row={row} {...focus.rowProps(row.url)} linked={linkedOf(row.url)} />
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
  const [open, setOpen] = useState(false)
  if (open) return <HostPage {...input} />
  return (
    <Button
      variant="ghost"
      size="xs"
      fullWidth
      align="start"
      className="mt-0.5 px-2.5 py-1.5 text-text-tertiary"
      onClick={() => setOpen(true)}
    >
      {input.named ? `Show more from ${input.host}` : 'Show more'}
    </Button>
  )
}
