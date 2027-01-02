import { match } from '@openwaggle/ts-match'
import { Search, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Button } from '@/shared/ui/Button'
import { TextInput } from '@/shared/ui/TextInput'
import { useProjects } from '../hooks/useProjects'
import type { PullRequestLists } from '../hooks/usePullRequestLists'
import {
  BAR_FILTER_CHIPS,
  chipValue,
  FILTER_CHIPS,
  FILTER_NAMES,
  offersFilter,
  type PullRequestFilterChip as Chip,
  setFilterCount,
} from '../lib/pull-request-filters'
import { loadedValues } from '../lib/pull-request-list-model'
import { usePullRequestsViewStore } from '../state/pull-requests-view-store'
import { PullRequestAddFilter, PullRequestFilterChip } from './PullRequestFilterChip'
import { PullRequestFilterPicker, pickerRole } from './PullRequestFilterPicker'

/** Clear all shows once this many filters are on: one has its own clear control. */
const CLEAR_ALL_FROM = 2

/** The focus target the "+ Filter" chip is known by. */
const ADD_FILTER = '\0add'

/** A request's text is short; a longer search matches nothing a row holds. */
const SEARCH_MAX_LENGTH = 200

/**
 * The list's search box, above the filters as the Issues tab's is: what is typed narrows the rows
 * the list holds at once, by title, repository, number and author.
 */
function PullRequestSearch() {
  const search = usePullRequestsViewStore((state) => state.search)
  const setSearch = usePullRequestsViewStore((state) => state.setSearch)
  return (
    <div className="relative flex items-center">
      <Search
        aria-hidden="true"
        className="pointer-events-none absolute left-2 size-3.5 text-text-tertiary"
      />
      <TextInput
        aria-label="Search pull requests"
        inputSize="sm"
        maxLength={SEARCH_MAX_LENGTH}
        placeholder="Search pull requests…"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
        className="h-7 pr-7 pl-7 text-xs"
      />
      {search === '' ? null : (
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label="Clear search"
          title="Clear search"
          onClick={() => setSearch('')}
          className="absolute right-1"
        >
          <X aria-hidden="true" className="size-3" />
        </Button>
      )}
    </div>
  )
}

/**
 * Story 36's filters under the search box, one chip for each as the design draws them: "+ Project",
 * "+ Checks" and "+ Label" while off (those some host's requests can answer), each opening its
 * choices; a solid chip with its value and a clear control for each one set; and Clear all once two
 * or more are on (the host menu in the bar counts). The filters the design has no chip for (Draft
 * and Author) stay in a "+ Filter" menu while they are off, so a saved view keeps its filters.
 */
export function PullRequestsFilterBar({ lists }: { readonly lists: PullRequestLists }) {
  const choice = usePullRequestsViewStore((state) => state.filters)
  const setFilter = usePullRequestsViewStore((state) => state.setFilter)
  const clearFilters = usePullRequestsViewStore((state) => state.clearFilters)
  const results = [lists.review.result, lists.mine.result, lists.involved.result]
  const loaded = loadedValues(results)
  const parts = results.flatMap((result) => result?.hosts ?? [])
  const projects = useProjects(loaded.projects)
  const [adding, setAdding] = useState(false)
  /** The chip whose choices are open: a set filter, or one just chosen from "+ Filter". */
  const [openChip, setOpenChip] = useState<Chip | null>(null)
  const bar = useRef<HTMLDivElement>(null)
  /** The chip that takes focus once a clear control has left, by its name; "" for the first chip. */
  const refocus = useRef<string | null>(null)
  const value = (chip: Chip) => chipValue(chip, choice, projects.label)
  // The design's chips, each with its own chip while off, if some host can answer it. Any other
  // filter is in "+ Filter" while off. A filter that is on stays shown, so a saved view's filter
  // can still be cleared.
  const isBarChip = (chip: Chip) => BAR_FILTER_CHIPS.some((barChip) => barChip === chip)
  const shown = FILTER_CHIPS.filter((chip) =>
    value(chip) !== null || chip === openChip ? true : isBarChip(chip) && offersFilter(chip, parts),
  )
  const unset = FILTER_CHIPS.filter(
    (chip) =>
      !isBarChip(chip) && value(chip) === null && chip !== openChip && offersFilter(chip, parts),
  )

  // A cleared chip keeps its place as the quiet one, and takes focus back from its clear control.
  useEffect(() => {
    const name = refocus.current
    if (name === null) return
    refocus.current = null
    const selector = match(name)
      .with('', () => '[data-filter-chip] button')
      .with(ADD_FILTER, () => '[data-filter-add]')
      .otherwise(() => `[data-filter-chip="${name}"] button`)
    bar.current?.querySelector<HTMLElement>(selector)?.focus()
  }, [choice, openChip])

  const closeChip = (chip: Chip) => {
    // A filter only "+ Filter" offers goes, closed with no choice, and hands focus back to it.
    // The store's own state: a choice made a moment ago is not in this render's `choice` yet.
    if (!isBarChip(chip) && usePullRequestsViewStore.getState().filters[chip] === null) {
      refocus.current = ADD_FILTER
    }
    setOpenChip(null)
  }

  return (
    <div
      ref={bar}
      role="group"
      aria-label="Filters"
      className="flex shrink-0 flex-col gap-1.5 px-2.5 py-2"
    >
      <PullRequestSearch />
      <div className="flex flex-wrap items-center gap-1.5">
        {shown.map((chip) => (
          <PullRequestFilterChip
            key={chip}
            name={FILTER_NAMES[chip]}
            value={value(chip)}
            role={pickerRole(chip)}
            open={openChip === chip}
            onOpenChange={(open) => (open ? setOpenChip(chip) : closeChip(chip))}
            onClear={() => {
              refocus.current = FILTER_NAMES[chip]
              setFilter(chip, null)
            }}
          >
            <PullRequestFilterPicker
              chip={chip}
              sources={{ projects, labels: loaded.labels, authors: loaded.authors }}
              close={() => closeChip(chip)}
            />
          </PullRequestFilterChip>
        ))}
        {unset.length === 0 ? null : (
          <PullRequestAddFilter open={adding} onOpenChange={setAdding}>
            {unset.map((chip) => (
              <Button
                key={chip}
                variant="row"
                size="xs"
                radius="none"
                role="menuitem"
                onClick={() => {
                  setAdding(false)
                  setOpenChip(chip)
                }}
                className="min-h-7 px-3 text-xs"
              >
                {FILTER_NAMES[chip]}
              </Button>
            ))}
          </PullRequestAddFilter>
        )}
        {setFilterCount(choice) >= CLEAR_ALL_FROM ? (
          <Button
            variant="ghost"
            size="xs"
            leftIcon={<X aria-hidden="true" className="size-3" />}
            onClick={() => {
              refocus.current = ''
              clearFilters()
            }}
            className="h-6 px-1.5"
          >
            Clear all
          </Button>
        ) : null}
      </div>
    </div>
  )
}
