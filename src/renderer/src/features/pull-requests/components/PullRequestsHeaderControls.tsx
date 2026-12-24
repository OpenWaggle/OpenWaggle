import { Check, ChevronDown, Filter, RefreshCw } from 'lucide-react'
import { useState } from 'react'
import { useChangeRequestFigure } from '@/queries/change-request-page'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import { Popover } from '@/shared/ui/Popover'
import { SidebarPageHeaderActions } from '@/shared/ui/SidebarPageHeaderSlot'
import type { PullRequestLists } from '../hooks/usePullRequestLists'
import { knownHosts } from '../lib/pull-request-list-model'
import { usePullRequestsViewStore } from '../state/pull-requests-view-store'

function HostItem({
  label,
  checked,
  onSelect,
}: {
  readonly label: string
  readonly checked: boolean
  readonly onSelect: () => void
}) {
  return (
    <Button
      variant="row"
      size="xs"
      radius="none"
      role="menuitemradio"
      aria-checked={checked}
      onClick={onSelect}
      className={cn('gap-2 px-3 text-xs', checked && 'text-accent')}
    >
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {checked ? <Check aria-hidden="true" className="size-3 shrink-0" /> : null}
    </Button>
  )
}

/** Which hosts the list reads: every connected one, or one (story 36's host filter). */
function HostMenu({ lists }: { readonly lists: PullRequestLists }) {
  const [open, setOpen] = useState(false)
  const { figure } = useChangeRequestFigure()
  const filters = usePullRequestsViewStore((state) => state.filters)
  const setFilters = usePullRequestsViewStore((state) => state.setFilters)
  const chosen = filters.hosts?.[0] ?? null
  // The figure reads every connected host whatever the filters, so a chosen host keeps the others.
  const hosts = knownHosts([figure, lists.review.result, lists.mine.result])

  function choose(host: string | null) {
    const { hosts: _hosts, ...rest } = filters
    setFilters(host === null ? rest : { ...rest, hosts: [host] })
    setOpen(false)
  }

  return (
    <Popover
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
          aria-haspopup="menu"
          aria-expanded={open}
          disabled={hosts.length === 0}
          leftIcon={<Filter aria-hidden="true" className="size-3" />}
          rightIcon={<ChevronDown aria-hidden="true" className="size-3" />}
          onClick={() => setOpen(!open)}
          className="h-7 max-w-48"
        >
          <span className="min-w-0 truncate">{chosen ?? 'All hosts'}</span>
        </Button>
      }
    >
      <HostItem label="All hosts" checked={chosen === null} onSelect={() => choose(null)} />
      {hosts.map(({ host }) => (
        <HostItem key={host} label={host} checked={chosen === host} onSelect={() => choose(host)} />
      ))}
    </Popover>
  )
}

/**
 * The page's controls in the frame's bar: the host menu and Refresh. Refresh reads every list
 * again; while a read runs its icon turns and it says so, and a press then does nothing more.
 */
export function PullRequestsHeaderControls({ lists }: { readonly lists: PullRequestLists }) {
  return (
    <SidebarPageHeaderActions>
      <HostMenu lists={lists} />
      <Button
        variant="secondary"
        size="icon-md"
        aria-label={lists.refreshing ? 'Refreshing' : 'Refresh'}
        title={lists.refreshing ? 'Refreshing…' : 'Refresh'}
        aria-busy={lists.refreshing}
        onClick={() => {
          if (!lists.refreshing) lists.refresh()
        }}
        className="size-7"
      >
        <RefreshCw
          aria-hidden="true"
          className={cn('size-3.5', lists.refreshing && 'animate-spin')}
        />
      </Button>
    </SidebarPageHeaderActions>
  )
}
