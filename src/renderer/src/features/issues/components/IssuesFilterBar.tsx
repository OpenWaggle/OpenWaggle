import { match } from '@openwaggle/ts-match'
import type { IssuePageList } from '@shared/types/issue-page'
import { Search, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Button } from '@/shared/ui/Button'
import { TextInput } from '@/shared/ui/TextInput'
import {
  ISSUE_FILTER_CHIPS,
  ISSUE_FILTER_NAMES,
  type IssueFilterChip,
  issueChipValue,
  normalizeIssueHandle,
  offersIssueFilter,
  setIssueFilterCount,
} from '../lib/issue-filters'
import { collectSuggestions, type IssueLoadedSuggestions } from '../lib/issue-list-model'
import { useIssuesViewStore } from '../state/issues-view-store'
import {
  IssueAddFilterButton,
  IssueFilterChipButton,
  IssueFilterValueEditor,
} from './IssueFilterChip'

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

function IssueSearchForm({
  initialValue,
  onCommit,
}: {
  readonly initialValue: string | null
  readonly onCommit: (value: string | null) => void
}) {
  const [draft, setDraft] = useState(initialValue ?? '')
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        const trimmed = draft.trim()
        onCommit(trimmed === '' ? null : trimmed)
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
        placeholder="Search issues…"
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        className="h-7 pr-7 pl-7 text-xs"
      />
      {draft !== '' || initialValue !== null ? (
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
  const [adding, setAdding] = useState(false)
  const [openChip, setOpenChip] = useState<IssueFilterChip | null>(null)
  const addButton = useRef<HTMLButtonElement>(null)
  const refocusAdd = useRef(false)

  const canSearch = offersIssueFilter('search', hosts) || choice.search !== null
  const shown = CHIP_FILTERS.filter(
    (chip) => issueChipValue(chip, choice) !== null || chip === openChip,
  )
  const unset = CHIP_FILTERS.filter(
    (chip) =>
      issueChipValue(chip, choice) === null && chip !== openChip && offersIssueFilter(chip, hosts),
  )

  useEffect(() => {
    if (!refocusAdd.current) return
    refocusAdd.current = false
    addButton.current?.focus()
  }, [choice, openChip])

  function closeChip(chip: IssueFilterChip) {
    if (useIssuesViewStore.getState().filters[chip] === null) refocusAdd.current = true
    setOpenChip(null)
  }

  return (
    <div role="group" aria-label="Filters" className="flex shrink-0 flex-col gap-1.5 px-2.5 py-2">
      {canSearch ? (
        <IssueSearchForm
          key={choice.search ?? ''}
          initialValue={choice.search}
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
            onOpenChange={(open) => (open ? setOpenChip(chip) : closeChip(chip))}
            onClear={() => {
              refocusAdd.current = true
              setFilter(chip, null)
            }}
          >
            <IssueFilterValueEditor
              label={ISSUE_FILTER_NAMES[chip]}
              currentValue={choice[chip]}
              suggestions={suggestionsForChip(chip, suggestions)}
              placeholder={FILTER_PLACEHOLDERS[chip]}
              onCommit={(value) => {
                const normalized =
                  value !== null && (chip === 'author' || chip === 'assignee')
                    ? normalizeIssueHandle(value)
                    : value
                setFilter(chip, normalized)
                closeChip(chip)
              }}
            />
          </IssueFilterChipButton>
        ))}
        {unset.length === 0 ? null : (
          <IssueAddFilterButton ref={addButton} open={adding} onOpenChange={setAdding}>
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
                {ISSUE_FILTER_NAMES[chip]}
              </Button>
            ))}
          </IssueAddFilterButton>
        )}
        {setIssueFilterCount(choice) >= CLEAR_ALL_FROM ? (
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
    </div>
  )
}
