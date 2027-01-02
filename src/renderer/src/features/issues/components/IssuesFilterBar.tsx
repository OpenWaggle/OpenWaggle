import { match } from '@openwaggle/ts-match'
import type { IssuePageList } from '@shared/types/issue-page'
import { Search, X } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Button } from '@/shared/ui/Button'
import { TextInput } from '@/shared/ui/TextInput'
import {
  ISSUE_FILTER_CHIPS,
  ISSUE_FILTER_MAX_LENGTH,
  ISSUE_FILTER_NAMES,
  type IssueFilterChip,
  issueChipValue,
  normalizeIssueFilterValue,
  offersIssueFilter,
  setIssueFilterCount,
} from '../lib/issue-filters'
import { collectSuggestions, type IssueLoadedSuggestions } from '../lib/issue-list-model'
import { useIssuesViewStore } from '../state/issues-view-store'
import { IssueFilterChipButton, IssueFilterValueEditor } from './IssueFilterChip'

const CLEAR_ALL_FROM = 2

const CHIP_FILTERS = ISSUE_FILTER_CHIPS.filter((chip) => chip !== 'search')

const FILTER_PLACEHOLDERS: Readonly<Record<IssueFilterChip, string>> = {
  repository: 'owner/repository',
  label: 'bug, enhancement…',
  author: 'username',
  assignee: 'username',
  search: 'Search issues…',
}

function suggestionsForChip(chip: IssueFilterChip, suggestions: IssueLoadedSuggestions) {
  return match(chip)
    .with('repository', () => suggestions.repositories)
    .with('label', () => suggestions.labels)
    .with('author', () => suggestions.authors)
    .with('assignee', () => suggestions.assignees)
    .with('search', () => [])
    .exhaustive()
}

/** How long typing rests before the search reaches the host: it filters as it is typed. */
const SEARCH_DEBOUNCE_MS = 300

function IssueSearchForm({
  committed,
  onCommit,
}: {
  /** The search the list is filtered by. */
  readonly committed: string | null
  readonly onCommit: (value: string | null) => void
}) {
  const [draft, setDraft] = useState(committed ?? '')
  const [seen, setSeen] = useState(committed)
  // A search set from elsewhere (a saved view, Clear all) replaces what was typed.
  if (committed !== seen) {
    setSeen(committed)
    if (normalizeIssueFilterValue('search', draft) !== committed) setDraft(committed ?? '')
  }
  const commitRef = useRef(onCommit)
  useLayoutEffect(() => {
    commitRef.current = onCommit
  })
  // The list filters as it is typed, once the typing rests; Enter does not wait.
  useEffect(() => {
    const next = normalizeIssueFilterValue('search', draft)
    if (next === committed) return undefined
    const timer = setTimeout(() => commitRef.current(next), SEARCH_DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [draft, committed])
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        onCommit(normalizeIssueFilterValue('search', draft))
      }}
      className="relative flex items-center"
    >
      <Search
        aria-hidden="true"
        className="pointer-events-none absolute left-2 size-3.5 text-text-tertiary"
      />
      <TextInput
        aria-label="Search issues"
        inputSize="sm"
        maxLength={ISSUE_FILTER_MAX_LENGTH}
        placeholder="Search issues…"
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        className="h-7 pr-7 pl-7 text-xs"
      />
      {draft !== '' ? (
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label="Clear search"
          title="Clear search"
          onClick={() => {
            setDraft('')
            onCommit(null)
          }}
          className="absolute right-1"
        >
          <X aria-hidden="true" className="size-3" />
        </Button>
      ) : null}
    </form>
  )
}

export function IssuesFilterBar({ result }: { readonly result: IssuePageList | null }) {
  const choice = useIssuesViewStore((state) => state.filters)
  const setFilter = useIssuesViewStore((state) => state.setFilter)
  const clearFilters = useIssuesViewStore((state) => state.clearFilters)
  const hosts = result?.hosts ?? []
  const suggestions = collectSuggestions(result)
  const [openChip, setOpenChip] = useState<IssueFilterChip | null>(null)

  const canSearch = offersIssueFilter('search', hosts) || choice.search !== null
  // One chip for each filter some host can answer, quiet while off; a filter that is on stays
  // shown, so a saved view's filter can still be cleared.
  const shown = CHIP_FILTERS.filter(
    (chip) =>
      issueChipValue(chip, choice) !== null || chip === openChip || offersIssueFilter(chip, hosts),
  )

  const bar = useRef<HTMLDivElement>(null)
  /** The chip that takes focus once its clear control has left, by name; "" for the first. */
  const refocus = useRef<string | null>(null)
  useEffect(() => {
    const name = refocus.current
    if (name === null) return
    refocus.current = null
    const selector =
      name === '' ? '[data-filter-chip] button' : `[data-filter-chip="${name}"] button`
    bar.current?.querySelector<HTMLElement>(selector)?.focus()
  }, [choice])

  const closeChip = () => setOpenChip(null)

  return (
    <div
      ref={bar}
      role="group"
      aria-label="Filters"
      className="flex shrink-0 flex-col gap-1.5 px-2.5 py-2"
    >
      {canSearch ? (
        <IssueSearchForm
          committed={choice.search}
          onCommit={(value) => setFilter('search', value)}
        />
      ) : null}

      <div className="flex flex-wrap items-center gap-1.5">
        {shown.map((chip) => (
          <IssueFilterChipButton
            key={chip}
            name={ISSUE_FILTER_NAMES[chip]}
            value={issueChipValue(chip, choice)}
            open={openChip === chip}
            onOpenChange={(open) => (open ? setOpenChip(chip) : closeChip())}
            onClear={() => {
              refocus.current = ISSUE_FILTER_NAMES[chip]
              setFilter(chip, null)
            }}
          >
            <IssueFilterValueEditor
              label={ISSUE_FILTER_NAMES[chip]}
              currentValue={choice[chip]}
              suggestions={suggestionsForChip(chip, suggestions)}
              placeholder={FILTER_PLACEHOLDERS[chip]}
              normalize={(raw) => normalizeIssueFilterValue(chip, raw)}
              onCommit={(value) => {
                setFilter(chip, value)
                closeChip()
              }}
            />
          </IssueFilterChipButton>
        ))}
        {setIssueFilterCount(choice) >= CLEAR_ALL_FROM ? (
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
