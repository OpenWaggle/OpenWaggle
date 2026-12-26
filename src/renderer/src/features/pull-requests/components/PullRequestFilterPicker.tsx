import {
  CHECKS_WORDS,
  FILTER_NAMES,
  type PullRequestChecksFilter,
  type PullRequestFilterChip as Chip,
} from '../lib/pull-request-filters'
import { usePullRequestsViewStore } from '../state/pull-requests-view-store'
import { MenuRadioItem } from './MenuRadioItem'
import { PullRequestTextFilter } from './PullRequestTextFilter'

const CHECKS = Object.keys(CHECKS_WORDS).filter((key): key is PullRequestChecksFilter =>
  Object.hasOwn(CHECKS_WORDS, key),
)

const DRAFTS = [
  [null, 'Drafts and ready'],
  [true, 'Drafts only'],
  [false, 'No drafts'],
] as const

/** Whether a filter's choices are a list (a menu) or a typed value (a small dialog). */
export function pickerRole(chip: Chip) {
  return chip === 'label' || chip === 'author' ? 'dialog' : 'menu'
}

export interface FilterPickerSources {
  /** Project paths to offer, and each one's name. */
  readonly projects: { readonly paths: readonly string[]; readonly label: (path: string) => string }
  readonly labels: readonly string[]
  readonly authors: readonly string[]
}

/** One filter's choices, the "any" choice first; choosing one sets it and calls `close`. */
export function PullRequestFilterPicker({
  chip,
  sources,
  close,
}: {
  readonly chip: Chip
  readonly sources: FilterPickerSources
  readonly close: () => void
}) {
  const choice = usePullRequestsViewStore((state) => state.filters)
  const setFilter = usePullRequestsViewStore((state) => state.setFilter)
  const set = <K extends Chip>(key: K, value: (typeof choice)[K]) => {
    setFilter(key, value)
    close()
  }

  if (chip === 'project') {
    return (
      <>
        <MenuRadioItem
          label="Any project"
          checked={choice.project === null}
          onSelect={() => set('project', null)}
        />
        {sources.projects.paths.map((path) => (
          <MenuRadioItem
            key={path}
            label={sources.projects.label(path)}
            title={path}
            checked={choice.project === path}
            onSelect={() => set('project', path)}
          />
        ))}
      </>
    )
  }
  if (chip === 'checks') {
    return [null, ...CHECKS].map((checks) => (
      <MenuRadioItem
        key={checks ?? 'any'}
        label={checks === null ? 'Any checks' : CHECKS_WORDS[checks]}
        checked={choice.checks === checks}
        onSelect={() => set('checks', checks)}
      />
    ))
  }
  if (chip === 'draft') {
    return DRAFTS.map(([draft, label]) => (
      <MenuRadioItem
        key={label}
        label={label}
        checked={choice.draft === draft}
        onSelect={() => set('draft', draft)}
      />
    ))
  }
  const typed = chip === 'label' ? sources.labels : sources.authors
  return (
    <PullRequestTextFilter
      name={FILTER_NAMES[chip]}
      value={choice[chip]}
      suggestions={typed}
      placeholder={chip === 'label' ? 'Label name' : 'Login'}
      onApply={(value) => set(chip, value)}
    />
  )
}
