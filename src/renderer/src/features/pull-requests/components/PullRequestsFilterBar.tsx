import { X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Button } from '@/shared/ui/Button'
import { useProjects } from '../hooks/useProjects'
import type { PullRequestLists } from '../hooks/usePullRequestLists'
import {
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

/**
 * Story 36's filters under the tabs: one quiet "+ Filter" chip whose menu lists the filters not
 * set that some host's requests can answer, a solid chip with its value and a clear control for each one set, and Clear all once two or
 * more are on (the host menu in the bar counts). A filter chosen from the menu shows as a chip at
 * once with its choices open; closed without a choice, it goes, and focus returns to "+ Filter".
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
  const addButton = useRef<HTMLButtonElement>(null)
  const refocusAdd = useRef(false)
  const value = (chip: Chip) => chipValue(chip, choice, projects.label)
  const shown = FILTER_CHIPS.filter((chip) => value(chip) !== null || chip === openChip)
  // A filter that is on stays shown, so a saved view's filter can still be cleared.
  const unset = FILTER_CHIPS.filter(
    (chip) => value(chip) === null && chip !== openChip && offersFilter(chip, parts),
  )

  // A chip that goes (cleared, or closed with no choice) hands focus to "+ Filter".
  useEffect(() => {
    if (!refocusAdd.current) return
    refocusAdd.current = false
    addButton.current?.focus()
  }, [choice, openChip])

  const closeChip = (chip: Chip) => {
    // The store's own state: a choice made a moment ago is not in this render's `choice` yet.
    if (usePullRequestsViewStore.getState().filters[chip] === null) refocusAdd.current = true
    setOpenChip(null)
  }

  return (
    <div
      role="group"
      aria-label="Filters"
      className="flex shrink-0 flex-wrap items-center gap-1.5 px-2.5 py-2"
    >
      {shown.map((chip) => (
        <PullRequestFilterChip
          key={chip}
          name={FILTER_NAMES[chip]}
          value={value(chip)}
          role={pickerRole(chip)}
          open={openChip === chip}
          onOpenChange={(open) => (open ? setOpenChip(chip) : closeChip(chip))}
          onClear={() => {
            refocusAdd.current = true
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
        <PullRequestAddFilter ref={addButton} open={adding} onOpenChange={setAdding}>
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
            refocusAdd.current = true
            clearFilters()
          }}
          className="h-6 px-1.5"
        >
          Clear all
        </Button>
      ) : null}
    </div>
  )
}
