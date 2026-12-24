import { X } from 'lucide-react'
import { useSessionStore } from '@/features/sessions/state'
import { usePreferencesStore } from '@/features/settings/state'
import { projectName } from '@/shared/lib/format'
import { Button } from '@/shared/ui/Button'
import type { PullRequestLists } from '../hooks/usePullRequestLists'
import {
  CHECKS_WORDS,
  chipValue,
  FILTER_NAMES,
  hasFilters,
  type PullRequestChecksFilter,
  type PullRequestFilterChip as Chip,
} from '../lib/pull-request-filters'
import { loadedValues } from '../lib/pull-request-list-model'
import { usePullRequestsViewStore } from '../state/pull-requests-view-store'
import { MenuRadioItem } from './MenuRadioItem'
import { PullRequestFilterChip } from './PullRequestFilterChip'
import { PullRequestTextFilter } from './PullRequestTextFilter'

const CHECKS = Object.keys(CHECKS_WORDS).filter((key): key is PullRequestChecksFilter =>
  Object.hasOwn(CHECKS_WORDS, key),
)

/** The projects the Sidebar lists: recent ones and those with Sessions, with their own names. */
function useProjects() {
  const recent = usePreferencesStore((state) => state.settings.recentProjects)
  const names = usePreferencesStore((state) => state.settings.projectDisplayNames)
  const sessions = useSessionStore((state) => state.sessions)
  const paths = [
    ...new Set([...recent, ...sessions.flatMap((session) => session.projectPath ?? [])]),
  ]
  const label = (path: string) => names[path] ?? projectName(path)
  return { paths, label }
}

/**
 * Story 36's filter chips under the tabs: project, checks, draft, label and author, then Clear all
 * when any is on (the host menu in the bar counts too). Saved views join here when they land.
 */
export function PullRequestsFilterBar({ lists }: { readonly lists: PullRequestLists }) {
  const choice = usePullRequestsViewStore((state) => state.filters)
  const setFilter = usePullRequestsViewStore((state) => state.setFilter)
  const clearFilters = usePullRequestsViewStore((state) => state.clearFilters)
  const projects = useProjects()
  const loaded = loadedValues([lists.review.result, lists.mine.result])
  const value = (chip: Chip) => chipValue(chip, choice, projects.label)

  return (
    <div
      role="group"
      aria-label="Filters"
      className="flex shrink-0 flex-wrap items-center gap-1.5 px-2.5 py-2"
    >
      <PullRequestFilterChip name={FILTER_NAMES.project} value={value('project')} role="menu">
        {(close) => (
          <>
            <MenuRadioItem
              label="Any project"
              checked={choice.project === null}
              onSelect={() => {
                setFilter('project', null)
                close()
              }}
            />
            {projects.paths.map((path) => (
              <MenuRadioItem
                key={path}
                label={projects.label(path)}
                title={path}
                checked={choice.project === path}
                onSelect={() => {
                  setFilter('project', path)
                  close()
                }}
              />
            ))}
          </>
        )}
      </PullRequestFilterChip>
      <PullRequestFilterChip name={FILTER_NAMES.checks} value={value('checks')} role="menu">
        {(close) =>
          [null, ...CHECKS].map((checks) => (
            <MenuRadioItem
              key={checks ?? 'any'}
              label={checks === null ? 'Any checks' : CHECKS_WORDS[checks]}
              checked={choice.checks === checks}
              onSelect={() => {
                setFilter('checks', checks)
                close()
              }}
            />
          ))
        }
      </PullRequestFilterChip>
      <PullRequestFilterChip name={FILTER_NAMES.draft} value={value('draft')} role="menu">
        {(close) =>
          (
            [
              [null, 'Drafts and ready'],
              [true, 'Drafts only'],
              [false, 'No drafts'],
            ] as const
          ).map(([draft, label]) => (
            <MenuRadioItem
              key={label}
              label={label}
              checked={choice.draft === draft}
              onSelect={() => {
                setFilter('draft', draft)
                close()
              }}
            />
          ))
        }
      </PullRequestFilterChip>
      <PullRequestFilterChip name={FILTER_NAMES.label} value={value('label')} role="dialog">
        {(close) => (
          <PullRequestTextFilter
            name={FILTER_NAMES.label}
            value={choice.label}
            suggestions={loaded.labels}
            placeholder="Label name"
            onApply={(label) => {
              setFilter('label', label)
              close()
            }}
          />
        )}
      </PullRequestFilterChip>
      <PullRequestFilterChip name={FILTER_NAMES.author} value={value('author')} role="dialog">
        {(close) => (
          <PullRequestTextFilter
            name={FILTER_NAMES.author}
            value={choice.author}
            suggestions={loaded.authors}
            placeholder="Login"
            onApply={(author) => {
              setFilter('author', author)
              close()
            }}
          />
        )}
      </PullRequestFilterChip>
      {hasFilters(choice) ? (
        <Button
          variant="ghost"
          size="xs"
          leftIcon={<X aria-hidden="true" className="size-3" />}
          onClick={clearFilters}
          className="h-6 px-1.5"
        >
          Clear all
        </Button>
      ) : null}
    </div>
  )
}
