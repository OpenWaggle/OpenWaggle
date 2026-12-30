import {
  browseExtensionDirectory,
  DEFAULT_EXTENSION_DIRECTORY_SORT,
  EXTENSION_DIRECTORY_SORTS,
  type ExtensionDirectoryFilter,
  type ExtensionDirectorySort,
  extensionDirectoryFilters,
  isExtensionDirectorySort,
} from '@shared/extensions-directory/browse'
import {
  EXTENSION_CATEGORY_LABELS,
  type ExtensionDirectoryEntry,
  extensionDirectoryInstallSource,
  PI_PACKAGES_URL,
} from '@shared/extensions-directory/contract'
import type { ExtensionDirectoryView } from '@shared/types/extension-directory'
import { ExternalLink, LayoutGrid, List, RefreshCw } from 'lucide-react'
import { useState } from 'react'
import { useExtensionsBrowseStore } from '@/features/settings/state/extensions-browse-store'
import { REFRESH_ICON_SPIN_CLASS, useRefreshFeedback } from '@/shared/hooks/useRefreshFeedback'
import { cn } from '@/shared/lib/cn'
import { api } from '@/shared/lib/ipc'
import { createRendererLogger } from '@/shared/lib/logger'
import { Button } from '@/shared/ui/Button'
import { Select } from '@/shared/ui/Select'
import {
  BrowseExtensionCard,
  BrowseExtensionRow,
  type BrowseEntryState,
} from './BrowseExtensionEntry'

const logger = createRendererLogger('extensions')

/** Entries Browse renders at first, and adds with each Show more. */
const BROWSE_PAGE_SIZE = 60

function filterLabel(filter: ExtensionDirectoryFilter) {
  return filter === 'all' ? 'All' : EXTENSION_CATEGORY_LABELS[filter]
}

function CategoryChips({
  filters,
  selected,
  onSelect,
}: {
  readonly filters: readonly ExtensionDirectoryFilter[]
  readonly selected: ExtensionDirectoryFilter
  readonly onSelect: (filter: ExtensionDirectoryFilter) => void
}) {
  return (
    <div role="group" aria-label="Category" className="flex flex-wrap gap-1.5">
      {filters.map((filter) => (
        <Button
          key={filter}
          variant="unstyled"
          aria-pressed={filter === selected}
          onClick={() => onSelect(filter)}
          className={cn(
            'rounded-full border px-2.5 py-0.5 text-xs',
            filter === selected
              ? 'border-accent/50 bg-accent-fill/10 text-accent'
              : 'border-transparent bg-bg-tertiary text-text-tertiary hover:text-text-secondary',
          )}
        >
          {filterLabel(filter)}
        </Button>
      ))}
    </div>
  )
}

function LayoutAndSort({
  sort,
  onSort,
}: {
  readonly sort: ExtensionDirectorySort
  readonly onSort: (sort: ExtensionDirectorySort) => void
}) {
  const layout = useExtensionsBrowseStore((state) => state.layout)
  const setLayout = useExtensionsBrowseStore((state) => state.setLayout)
  return (
    <div className="flex shrink-0 items-center gap-1">
      <Select
        selectSize="xs"
        aria-label="Sort"
        value={sort}
        onChange={(event) => {
          if (isExtensionDirectorySort(event.target.value)) onSort(event.target.value)
        }}
      >
        {EXTENSION_DIRECTORY_SORTS.map((option) => (
          <option key={option.id} value={option.id}>
            {option.label}
          </option>
        ))}
      </Select>
      <div role="group" aria-label="Layout" className="flex gap-1">
        <Button
          size="icon-sm"
          aria-label="List"
          aria-pressed={layout === 'list'}
          className={cn(layout === 'list' && 'border-accent/50 text-accent')}
          onClick={() => setLayout('list')}
        >
          <List className="size-3.5" aria-hidden="true" />
        </Button>
        <Button
          size="icon-sm"
          aria-label="Grid"
          aria-pressed={layout === 'grid'}
          className={cn(layout === 'grid' && 'border-accent/50 text-accent')}
          onClick={() => setLayout('grid')}
        >
          <LayoutGrid className="size-3.5" aria-hidden="true" />
        </Button>
      </div>
    </div>
  )
}

function ListOrigin({
  view,
  refreshing,
  onRefresh,
}: {
  readonly view: ExtensionDirectoryView
  readonly refreshing: boolean
  readonly onRefresh: () => void
}) {
  const offline = view.refreshError !== null
  const text = offline
    ? view.origin === 'snapshot'
      ? 'openwaggle.ai could not be reached, so this is the list that shipped with OpenWaggle.'
      : 'openwaggle.ai could not be reached, so this is the list fetched earlier.'
    : 'Listed by their authors; OpenWaggle reviews none of them. The list updates every few hours.'
  const { spinning, trigger } = useRefreshFeedback(refreshing)
  return (
    <div className="flex items-center justify-between gap-3 text-xs text-text-muted">
      <span role={offline ? 'status' : undefined}>{text}</span>
      <Button
        size="xs"
        variant="ghost"
        disabled={refreshing}
        aria-busy={refreshing}
        onClick={() => {
          trigger()
          onRefresh()
        }}
        leftIcon={
          <RefreshCw
            className={cn('size-3', spinning && REFRESH_ICON_SPIN_CLASS)}
            aria-hidden="true"
          />
        }
      >
        {refreshing ? 'Checking…' : 'Check for new extensions'}
      </Button>
    </div>
  )
}

function PiPackagesFooter() {
  return (
    <p className="flex items-center gap-1.5 text-xs text-text-tertiary">
      <ExternalLink className="size-3" aria-hidden="true" />
      {/* One inline run, so the flex gap stays between the icon and the text, not before the stop. */}
      <span>
        Looking for Pi packages? They are listed on{' '}
        <Button
          variant="link"
          size="none"
          className="text-xs"
          onClick={() => {
            api.openExternal(PI_PACKAGES_URL).catch((error: unknown) => {
              logger.warn('Failed to open pi.dev/packages', { error: String(error) })
            })
          }}
        >
          pi.dev/packages
        </Button>
        .
      </span>
    </p>
  )
}

export interface BrowseInstallState {
  /** The entries installed from their own source; one with the same id from elsewhere is not. */
  readonly installedIds: ReadonlySet<string>
  readonly busyKey: string | null
  readonly install: (source: string) => void
}

/**
 * Browse: the list of OpenWaggle extensions (issue #671), by category, sorted, as a list or a
 * grid. The chip and the sort hold across both layouts; the layout is remembered.
 */
export function BrowseExtensionsTab({
  view,
  refreshing,
  onRefresh,
  installs,
  initialFilter = 'all',
}: {
  readonly view: ExtensionDirectoryView
  readonly refreshing: boolean
  readonly onRefresh: () => void
  readonly installs: BrowseInstallState
  /** The category chosen when Browse opens, as another page asked ("Find memory extensions"). */
  readonly initialFilter?: ExtensionDirectoryFilter
}) {
  const [filter, setFilter] = useState<ExtensionDirectoryFilter>(initialFilter)
  const [sort, setSort] = useState<ExtensionDirectorySort>(DEFAULT_EXTENSION_DIRECTORY_SORT)
  const [limit, setLimit] = useState(BROWSE_PAGE_SIZE)
  const layout = useExtensionsBrowseStore((state) => state.layout)
  const entries = view.directory.entries
  // The React Compiler keeps this result until the list, the chip or the sort changes, so a
  // busy key or a layout switch does not sort the whole list again.
  const matching = browseExtensionDirectory(entries, { filter, sort })
  const shown = matching.slice(0, limit)
  const more = Math.min(BROWSE_PAGE_SIZE, matching.length - shown.length)
  function selectFilter(next: ExtensionDirectoryFilter) {
    setFilter(next)
    setLimit(BROWSE_PAGE_SIZE)
  }
  function selectSort(next: ExtensionDirectorySort) {
    setSort(next)
    setLimit(BROWSE_PAGE_SIZE)
  }
  function stateOf(entry: ExtensionDirectoryEntry) {
    const source = extensionDirectoryInstallSource(entry.source)
    const state: BrowseEntryState = {
      installed: installs.installedIds.has(entry.id),
      installing: installs.busyKey === `install:${source}`,
      disabled: installs.busyKey !== null,
    }
    return { source, state }
  }
  return (
    <div className="space-y-3">
      <ListOrigin view={view} refreshing={refreshing} onRefresh={onRefresh} />
      <div className="flex items-start justify-between gap-3">
        <CategoryChips
          filters={extensionDirectoryFilters(entries)}
          selected={filter}
          onSelect={selectFilter}
        />
        <LayoutAndSort sort={sort} onSort={selectSort} />
      </div>
      {shown.length === 0 ? (
        <p className="rounded-lg border border-border bg-bg-secondary/30 px-3 py-6 text-center text-xs text-text-muted">
          {entries.length === 0
            ? 'No extensions are listed yet.'
            : `No ${filterLabel(filter)} extensions are listed yet.`}
        </p>
      ) : (
        <ul
          aria-label="Listed extensions"
          className={cn(
            layout === 'grid'
              ? 'grid grid-cols-[repeat(auto-fill,minmax(14rem,1fr))] gap-2.5'
              : 'overflow-hidden rounded-lg border border-border bg-bg-secondary/30',
          )}
        >
          {shown.map((entry) => {
            const { source, state } = stateOf(entry)
            const onInstall = () => installs.install(source)
            return layout === 'grid' ? (
              <BrowseExtensionCard
                key={entry.id}
                entry={entry}
                state={state}
                onInstall={onInstall}
              />
            ) : (
              <BrowseExtensionRow
                key={entry.id}
                entry={entry}
                state={state}
                onInstall={onInstall}
              />
            )
          })}
        </ul>
      )}
      {more > 0 ? (
        <div className="flex justify-center">
          <Button size="xs" onClick={() => setLimit(limit + BROWSE_PAGE_SIZE)}>
            Show {more} more
          </Button>
        </div>
      ) : null}
      <PiPackagesFooter />
    </div>
  )
}
