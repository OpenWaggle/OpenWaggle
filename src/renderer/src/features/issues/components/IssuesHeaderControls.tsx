import type { IssuePageList } from '@shared/types/issue-page'
import { useQueryClient } from '@tanstack/react-query'
import { Check, ChevronDown, Filter, Plus, RefreshCw } from 'lucide-react'
import { useState } from 'react'
import { refreshIssuesPage } from '@/queries/issue-page'
import { useKnownIssueHosts } from '@/queries/issue-page-cache'
import { REFRESH_ICON_SPIN_CLASS, useRefreshFeedback } from '@/shared/hooks/useRefreshFeedback'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import { Popover } from '@/shared/ui/Popover'
import { SidebarPageHeaderActions } from '@/shared/ui/SidebarPageHeaderActions'
import { canCreateAnyIssue } from '../lib/issue-list-model'
import { useIssuesViewStore } from '../state/issues-view-store'

function HostFilterMenu({ result }: { readonly result: IssuePageList | null }) {
  const [open, setOpen] = useState(false)
  const chosen = useIssuesViewStore((state) => state.filters.host)
  const setFilter = useIssuesViewStore((state) => state.setFilter)
  const hosts = useKnownIssueHosts(result, chosen)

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
          disabled={hosts.length === 0 && chosen === null}
          aria-label={chosen ?? 'All hosts'}
          title={chosen ?? 'All hosts'}
          leftIcon={<Filter aria-hidden="true" className="size-3" />}
          rightIcon={
            <ChevronDown aria-hidden="true" className="size-3 @max-[36rem]/page-bar:hidden" />
          }
          onClick={() => setOpen(!open)}
          className="relative h-7 max-w-44"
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
      <Button
        variant="row"
        size="xs"
        radius="none"
        role="menuitemradio"
        aria-checked={chosen === null}
        title="All hosts"
        onClick={() => choose(null)}
        className={cn('min-h-7 gap-2 px-3 text-xs', chosen === null && 'text-accent')}
      >
        <span className="min-w-0 flex-1 truncate">All hosts</span>
        {chosen === null ? <Check aria-hidden="true" className="size-3 shrink-0" /> : null}
      </Button>
      {hosts.map((host) => (
        <Button
          key={host}
          variant="row"
          size="xs"
          radius="none"
          role="menuitemradio"
          aria-checked={chosen === host}
          title={host}
          onClick={() => choose(host)}
          className={cn('min-h-7 gap-2 px-3 text-xs', chosen === host && 'text-accent')}
        >
          <span className="min-w-0 flex-1 truncate">{host}</span>
          {chosen === host ? <Check aria-hidden="true" className="size-3 shrink-0" /> : null}
        </Button>
      ))}
    </Popover>
  )
}

export function IssuesHeaderControls({
  result,
  refreshing,
  selected,
  onNewIssue,
}: {
  readonly result: IssuePageList | null
  readonly refreshing: boolean
  readonly selected: string | null
  readonly onNewIssue: () => void
}) {
  const queryClient = useQueryClient()
  const [manualRefreshing, setManualRefreshing] = useState(false)
  const canCreate = canCreateAnyIssue(result)
  const busy = manualRefreshing || refreshing
  const { spinning, trigger } = useRefreshFeedback(busy)

  async function handleRefresh() {
    if (busy) return
    trigger()
    setManualRefreshing(true)
    try {
      await refreshIssuesPage(queryClient, selected)
    } finally {
      setManualRefreshing(false)
    }
  }

  return (
    <SidebarPageHeaderActions>
      <Button
        variant="primary"
        size="xs"
        disabled={!canCreate}
        aria-label="New issue"
        title={canCreate ? 'Create a new issue' : 'Connect a host that supports creating issues'}
        leftIcon={<Plus aria-hidden="true" className="size-3.5" />}
        onClick={onNewIssue}
        className="h-7"
      >
        <span className="@max-[36rem]/page-bar:hidden">New issue</span>
      </Button>
      <HostFilterMenu result={result} />
      <Button
        variant="secondary"
        size="none"
        aria-label={busy ? 'Refreshing' : 'Refresh'}
        title={busy ? 'Refreshing…' : 'Refresh'}
        aria-busy={busy}
        onClick={() => void handleRefresh()}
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
