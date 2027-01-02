import { ChevronDown, Filter, RefreshCw } from 'lucide-react'
import { useState } from 'react'
import { useChangeRequestFigure } from '@/queries/change-request-page'
import { REFRESH_ICON_SPIN_CLASS, useRefreshFeedback } from '@/shared/hooks/useRefreshFeedback'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import { Popover } from '@/shared/ui/Popover'
import { SidebarPageHeaderActions } from '@/shared/ui/SidebarPageHeaderActions'
import { usePageRefresh } from '../hooks/usePageRefresh'
import type { PullRequestLists } from '../hooks/usePullRequestLists'
import { knownHosts } from '../lib/pull-request-list-model'
import { usePullRequestsViewStore } from '../state/pull-requests-view-store'
import { MenuRadioItem } from './MenuRadioItem'

/** Which hosts the list reads: every connected one, or one (story 36's host filter). */
function HostMenu({ lists }: { readonly lists: PullRequestLists }) {
  const [open, setOpen] = useState(false)
  const { figure } = useChangeRequestFigure()
  const chosen = usePullRequestsViewStore((state) => state.filters.host)
  const setFilter = usePullRequestsViewStore((state) => state.setFilter)
  // The figure reads every connected host whatever the filters, so a chosen host keeps the others.
  const hosts = knownHosts([figure, lists.review.result, lists.mine.result, lists.involved.result])

  function choose(host: string | null) {
    setFilter('host', host)
    setOpen(false)
  }

  return (
    <Popover
      escapeClipping
      open={open}
      onOpenChange={setOpen}
      placement="bottom-end"
      role="menu"
      ariaLabel="Hosts"
      className="min-w-48 py-1"
      trigger={
        <Button
          variant="secondary"
          size="xs"
          disabled={hosts.length === 0}
          aria-label={chosen ?? 'All hosts'}
          title={chosen ?? 'All hosts'}
          leftIcon={<Filter aria-hidden="true" className="size-3" />}
          rightIcon={
            <ChevronDown aria-hidden="true" className="size-3 @max-[36rem]/page-bar:hidden" />
          }
          onClick={() => setOpen(!open)}
          className="relative h-7 max-w-48"
        >
          {/* Under the bar's narrow width the button is its icon, and a dot says a host is chosen. */}
          <span className="min-w-0 truncate @max-[36rem]/page-bar:hidden">
            {chosen ?? 'All hosts'}
          </span>
          {chosen === null ? null : (
            <span
              aria-hidden="true"
              className="absolute top-0.5 right-0.5 hidden size-1.5 rounded-full bg-accent @max-[36rem]/page-bar:block"
            />
          )}
        </Button>
      }
    >
      <MenuRadioItem label="All hosts" checked={chosen === null} onSelect={() => choose(null)} />
      {hosts.map(({ host }) => (
        <MenuRadioItem
          key={host}
          label={host}
          checked={chosen === host}
          onSelect={() => choose(host)}
        />
      ))}
    </Popover>
  )
}

/**
 * The page's controls in the frame's bar: the host menu and Refresh. Refresh reads the lists, the
 * figure and the open request again past the Host's cache; while it or a list read runs its icon
 * turns and it says so, and a press then does nothing more.
 */
export function PullRequestsHeaderControls({
  lists,
  selected,
}: {
  readonly lists: PullRequestLists
  /** The open request's URL, or null when none is open. */
  readonly selected: string | null
}) {
  const { running, refresh } = usePageRefresh(selected)
  const busy = running || lists.refreshing
  const { spinning, trigger } = useRefreshFeedback(busy)
  return (
    <SidebarPageHeaderActions>
      <HostMenu lists={lists} />
      <Button
        variant="secondary"
        size="none"
        aria-label={busy ? 'Refreshing' : 'Refresh'}
        title={busy ? 'Refreshing…' : 'Refresh'}
        aria-busy={busy}
        onClick={() => {
          if (busy) return
          trigger()
          void refresh()
        }}
        className="size-7 p-0"
      >
        <RefreshCw
          aria-hidden="true"
          className={cn('size-3.5', spinning && REFRESH_ICON_SPIN_CLASS)}
        />
      </Button>
    </SidebarPageHeaderActions>
  )
}
