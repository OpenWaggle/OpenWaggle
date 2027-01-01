import type { ScheduledTaskRun } from '@shared/types/scheduled-task'
import { SCHEDULED_TASK_RUN_PAGE_LIMIT } from '@shared/types/scheduled-task'
import { useQuery } from '@tanstack/react-query'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { Fragment, useId, useRef, useState } from 'react'
import { scheduledTaskRunsQueryOptions } from '@/queries/scheduled-tasks'
import { ipcErrorMessage } from '@/shared/lib/ipc-error-message'
import { Button } from '@/shared/ui/Button'
import { SegmentedRadioGroup } from '@/shared/ui/SegmentedRadioGroup'
import { useOpenScheduledSession } from '../hooks/useOpenScheduledSession'
import {
  countRunHistory,
  filterRunHistory,
  foldQuietStreaks,
  pageRunHistory,
  RUN_HISTORY_FILTERS,
  RUN_HISTORY_PAGE_SIZE,
  type RunHistoryCounts,
  type RunHistoryFilter,
} from '../lib/run-history'
import { RUN_STATUS_LABELS } from '../lib/task-format'
import { RunRow, StreakBand } from './ScheduledTaskRunRows'

const FILTER_LABELS: Readonly<Record<RunHistoryFilter, string>> = {
  all: 'All',
  ...RUN_STATUS_LABELS,
}

/** The Host lists one page of runs, so a full one means older runs exist that no count covers. */
function runsText(count: number) {
  if (count >= SCHEDULED_TASK_RUN_PAGE_LIMIT) return `latest ${String(count)} runs`
  return `${String(count)} ${count === 1 ? 'run' : 'runs'}`
}

/** "20 runs · 6 started · 1 failed · 13 skipped": a count of none is left out. */
function HistorySummary({ counts }: { readonly counts: RunHistoryCounts }) {
  return (
    <span className="font-normal">
      {' · '}
      {runsText(counts.all)}
      {counts.started > 0 ? ` · ${String(counts.started)} started` : null}
      {counts.failed > 0 ? (
        <>
          {' · '}
          <span className="font-medium text-error-text">{String(counts.failed)} failed</span>
        </>
      ) : null}
      {counts.skipped > 0 ? ` · ${String(counts.skipped)} skipped` : null}
    </span>
  )
}

function RunList({
  runs,
  timeZone,
  onOpenSession,
}: {
  readonly runs: readonly ScheduledTaskRun[]
  readonly timeZone: string | null
  readonly onOpenSession: (sessionId: string) => void
}) {
  const [filter, setFilter] = useState<RunHistoryFilter>('all')
  const [openStreaks, setOpenStreaks] = useState<ReadonlySet<string>>(new Set())
  const [pages, setPages] = useState(1)
  const listRef = useRef<HTMLUListElement>(null)
  const counts = countRunHistory(runs)
  const entries = filterRunHistory(foldQuietStreaks(runs), filter)
  const { visible, hiddenRuns } = pageRunHistory(entries, pages)
  const streakKeys = entries.flatMap((entry) => (entry.kind === 'streak' ? [entry.key] : []))
  const allOpen = streakKeys.length > 0 && streakKeys.every((key) => openStreaks.has(key))

  const toggleStreak = (key: string) => {
    setOpenStreaks((current) => {
      const next = new Set(current)
      if (!next.delete(key)) next.add(key)
      return next
    })
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SegmentedRadioGroup
          label="Filter by status"
          value={filter}
          options={RUN_HISTORY_FILTERS.map((value) => ({
            value,
            label: `${FILTER_LABELS[value]} ${String(counts[value])}`,
          }))}
          onSelect={(value) => {
            setFilter(value)
            setPages(1)
          }}
        />
        {streakKeys.length > 0 ? (
          <Button
            variant="ghost"
            size="xs"
            onClick={() => setOpenStreaks(allOpen ? new Set() : new Set(streakKeys))}
          >
            {allOpen ? 'Fold all' : 'Unfold all'}
          </Button>
        ) : null}
      </div>
      {entries.length === 0 ? (
        <p className="rounded-lg border border-border bg-bg-card px-4 py-6 text-center text-xs text-text-tertiary">
          No {FILTER_LABELS[filter].toLowerCase()} runs.
        </p>
      ) : (
        <ul
          ref={listRef}
          tabIndex={-1}
          aria-label="Scheduled task runs"
          className="overflow-hidden rounded-lg border border-border bg-bg-card"
        >
          {visible.map((entry) => (
            <Fragment key={entry.key}>
              {entry.kind === 'streak' ? (
                <StreakBand
                  streak={entry}
                  timeZone={timeZone}
                  open={openStreaks.has(entry.key)}
                  onToggle={() => toggleStreak(entry.key)}
                  onOpenSession={onOpenSession}
                />
              ) : (
                <RunRow run={entry.run} timeZone={timeZone} onOpenSession={onOpenSession} />
              )}
            </Fragment>
          ))}
          {hiddenRuns > 0 ? (
            <li>
              <Button
                variant="ghost"
                size="xs"
                radius="none"
                fullWidth
                className="py-2"
                onClick={() => {
                  // The button leaves with the last page: keep keyboard focus in the list.
                  if (entries.length <= (pages + 1) * RUN_HISTORY_PAGE_SIZE) {
                    listRef.current?.focus({ preventScroll: true })
                  }
                  setPages((current) => current + 1)
                }}
              >
                Show older · {String(hiddenRuns)} more {hiddenRuns === 1 ? 'run' : 'runs'}
              </Button>
            </li>
          ) : null}
        </ul>
      )}
    </div>
  )
}

function RunHistoryBody({
  taskId,
  timeZone,
}: {
  readonly taskId: string
  readonly timeZone: string | null
}) {
  const runsQuery = useQuery(scheduledTaskRunsQueryOptions(taskId))
  const openSession = useOpenScheduledSession()
  const [open, setOpen] = useState(false)
  const listId = useId()
  const runs = runsQuery.data

  return (
    <section aria-label="Run history" className="space-y-2">
      <h2 className="text-xs font-medium text-text-tertiary">
        {runs && runs.length > 0 ? (
          <Button
            variant="unstyled"
            size="none"
            radius="sm"
            aria-expanded={open}
            aria-controls={listId}
            className="inline-flex flex-wrap items-center gap-1 text-left text-xs font-medium text-text-tertiary hover:text-text-secondary"
            onClick={() => setOpen((current) => !current)}
          >
            {open ? (
              <ChevronDown aria-hidden="true" className="size-3.5" />
            ) : (
              <ChevronRight aria-hidden="true" className="size-3.5" />
            )}
            History
            <HistorySummary counts={countRunHistory(runs)} />
          </Button>
        ) : (
          'History'
        )}
      </h2>
      {runsQuery.isError ? (
        <p role="alert" className="text-xs text-error-text">
          The history could not be loaded: {ipcErrorMessage(runsQuery.error)}
        </p>
      ) : null}
      {runs && runs.length === 0 ? (
        <p className="rounded-lg border border-border bg-bg-card px-4 py-6 text-center text-xs text-text-tertiary">
          This task has not run yet.
        </p>
      ) : null}
      {runs && runs.length > 0 ? (
        // Kept mounted while collapsed, so the filter, the pages and the open bands survive a close
        // and the toggle's aria-controls always names an element.
        <div id={listId} hidden={!open}>
          <RunList runs={runs} timeZone={timeZone} onOpenSession={openSession} />
        </div>
      ) : null}
    </section>
  )
}

/**
 * Every Scheduled task run, newest first, behind a one-line summary with its counts. Opened, it
 * folds consecutive Skipped runs that share a reason into bands and filters by status. Each task
 * starts collapsed, filtered to All, with every band folded.
 */
export function ScheduledTaskRunHistory({
  taskId,
  timeZone,
}: {
  readonly taskId: string
  readonly timeZone: string | null
}) {
  return <RunHistoryBody key={taskId} taskId={taskId} timeZone={timeZone} />
}
