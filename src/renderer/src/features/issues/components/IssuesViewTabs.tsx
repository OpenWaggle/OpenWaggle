import { match } from '@openwaggle/ts-match'
import type { IssueHostList } from '@shared/types/issue-page'
import type { KeyboardEvent } from 'react'
import { useIssueTabFigures } from '@/queries/issue-tab-figures'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import { SegmentedRadioGroup } from '@/shared/ui/SegmentedRadioGroup'
import {
  availableIssueStates,
  ISSUE_STATE_OPTIONS,
  ISSUE_VIEW_LABELS,
  ISSUE_VIEW_TABS,
} from '../lib/issue-list-model'
import { useIssuesViewStore } from '../state/issues-view-store'
import { IssueSavedViews } from './IssueSavedViews'
import { IssueSaveView } from './IssueSaveView'

function nextTabIndex(key: string, current: number, total: number) {
  return match(key)
    .with('ArrowRight', () => (current + 1) % total)
    .with('ArrowLeft', () => (current - 1 + total) % total)
    .with('Home', () => 0)
    .with('End', () => total - 1)
    .otherwise(() => null)
}

function handleIssueTabKey(event: KeyboardEvent<HTMLButtonElement>, index: number) {
  const next = nextTabIndex(event.key, index, ISSUE_VIEW_TABS.length)
  if (next === null) return
  event.preventDefault()
  const list = event.currentTarget.closest('[role="tablist"]')
  const target = list?.querySelectorAll('[role="tab"]').item(next)
  if (target instanceof HTMLButtonElement) {
    target.focus()
    target.click()
  }
}

export function IssuesViewTabs({
  hosts,
  idPrefix,
}: {
  readonly hosts: readonly IssueHostList[]
  readonly idPrefix: string
}) {
  const selectedView = useIssuesViewStore((state) => state.view)
  const setView = useIssuesViewStore((state) => state.setView)
  const selectedState = useIssuesViewStore((state) => state.state)
  const setState = useIssuesViewStore((state) => state.setState)
  const host = useIssuesViewStore((state) => state.filters.host)
  const figures = useIssueTabFigures(host)

  const supportedStates = availableIssueStates(hosts)
  const stateOptions = ISSUE_STATE_OPTIONS.filter((option) =>
    supportedStates.includes(option.value),
  )

  return (
    <div className="flex shrink-0 flex-col border-b border-border">
      <div className="@container/issue-tabs flex items-center gap-1 pr-1.5">
        <div className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto px-2 [scrollbar-width:none]">
          <div role="tablist" aria-label="Issue views" className="flex shrink-0 gap-0.5">
            {ISSUE_VIEW_TABS.map((view, index) => {
              const figure = figures[view]
              return (
                <Button
                  key={view}
                  id={`${idPrefix}-tab-${view}`}
                  variant="unstyled"
                  role="tab"
                  aria-selected={view === selectedView}
                  aria-controls={view === selectedView ? `${idPrefix}-panel` : undefined}
                  tabIndex={view === selectedView ? 0 : -1}
                  onClick={() => setView(view)}
                  onKeyDown={(event) => handleIssueTabKey(event, index)}
                  className={cn(
                    '-mb-px flex shrink-0 items-center gap-1.5 border-b-2 px-2 py-2 text-sm whitespace-nowrap',
                    view === selectedView
                      ? 'border-accent text-text-primary'
                      : 'border-transparent text-text-tertiary hover:text-text-secondary',
                  )}
                >
                  {ISSUE_VIEW_LABELS[view]}
                  {/* Drawn as "Assigned 3"; heard as "Assigned, 3 issues", "at least" when capped. */}
                  {figure === null ? null : (
                    <>
                      <span aria-hidden="true" className="text-xs text-text-tertiary tabular-nums">
                        {figure.count}
                        {figure.capped ? '+' : ''}
                      </span>
                      <span className="sr-only">
                        {`, ${figure.capped ? 'at least ' : ''}${figure.count} ${figure.count === 1 ? 'issue' : 'issues'}`}
                      </span>
                    </>
                  )}
                </Button>
              )
            })}
          </div>
          <IssueSavedViews />
        </div>
        <IssueSaveView />
      </div>
      {stateOptions.length > 1 ? (
        <div className="flex items-center border-t border-border-light px-2.5 py-1.5">
          <SegmentedRadioGroup
            label="Issue state"
            options={stateOptions}
            value={selectedState}
            onSelect={setState}
            fullWidth
          />
        </div>
      ) : null}
    </div>
  )
}
