import type { ScheduledTaskRun } from '@shared/types/scheduled-task'
import { ChevronDown, ChevronRight, ExternalLink } from 'lucide-react'
import { Button } from '@/shared/ui/Button'
import type { RunHistoryEntry } from '../lib/run-history'
import {
  formatAbsoluteTime,
  formatTimeRange,
  RUN_TRIGGER_LABELS,
  runOutcomeText,
  runReasonText,
} from '../lib/task-format'
import { ScheduledTaskRunStatus } from './ScheduledTaskParts'

export type RunStreak = Extract<RunHistoryEntry, { readonly kind: 'streak' }>

function triggerText(run: ScheduledTaskRun) {
  const label = RUN_TRIGGER_LABELS[run.trigger]
  if (run.trigger !== 'catch-up' || run.missedCount <= 1) return label
  return `${label} (${String(run.missedCount)} missed)`
}

export function RunRow({
  run,
  timeZone,
  showReason = true,
  onOpenSession,
}: {
  readonly run: ScheduledTaskRun
  readonly timeZone: string | null
  /** A streak's band already names the reason (and message) its runs share. */
  readonly showReason?: boolean
  readonly onOpenSession: (sessionId: string) => void
}) {
  const reason = showReason ? runReasonText(run) : null
  const outcome = runOutcomeText(run)
  const showNominal = run.trigger !== 'run-now' && run.nominalAt !== run.firedAt
  return (
    <li className="flex items-start gap-3 border-b border-border px-3 py-2 text-xs last:border-b-0">
      <div className="w-14 shrink-0 pt-px">
        <ScheduledTaskRunStatus run={run} />
      </div>
      <div className="min-w-0 flex-1 space-y-0.5">
        <div className="text-text-secondary">
          {formatAbsoluteTime(run.firedAt, timeZone)}
          <span className="text-text-tertiary"> · {triggerText(run)}</span>
        </div>
        {showNominal ? (
          <div className="text-text-muted">Due {formatAbsoluteTime(run.nominalAt, timeZone)}</div>
        ) : null}
        {reason ? <div className="text-text-secondary">{reason}</div> : null}
        {outcome ? <div className="text-text-tertiary">Outcome: {outcome}</div> : null}
      </div>
      {run.sessionId ? (
        <Button
          variant="ghost"
          size="xs"
          aria-label="Open Session"
          rightIcon={<ExternalLink className="size-3" />}
          onClick={() => {
            if (run.sessionId) onOpenSession(run.sessionId)
          }}
        >
          Open
        </Button>
      ) : null}
    </li>
  )
}

/** "5 skipped · Nothing to do · 8:30:02 AM – 10:30:01 AM GMT+1", opening onto its runs. */
export function StreakBand({
  streak,
  timeZone,
  open,
  onToggle,
  onOpenSession,
}: {
  readonly streak: RunStreak
  readonly timeZone: string | null
  readonly open: boolean
  readonly onToggle: () => void
  readonly onOpenSession: (sessionId: string) => void
}) {
  const newest = streak.runs[0]
  const oldest = streak.runs.at(-1)
  const Chevron = open ? ChevronDown : ChevronRight
  if (!newest || !oldest) return null
  return (
    <li className="border-b border-border last:border-b-0">
      <Button
        variant="row"
        size="none"
        radius="none"
        aria-expanded={open}
        className="items-start gap-2 bg-bg-tertiary px-3 py-1.5 text-xs text-text-tertiary hover:text-text-secondary"
        onClick={onToggle}
      >
        <Chevron aria-hidden="true" className="mt-px size-3.5 shrink-0" />
        <span className="min-w-0">
          <span className="font-medium text-text-secondary">
            {String(streak.runs.length)} skipped
          </span>
          {' · '}
          {runReasonText(newest)}
          {' · '}
          {formatTimeRange(oldest.firedAt, newest.firedAt, timeZone)}
        </span>
      </Button>
      {open ? (
        <ul className="ml-4 border-l-2 border-border-light">
          {streak.runs.map((run) => (
            <RunRow
              key={run.id}
              run={run}
              timeZone={timeZone}
              // A run whose message differs from the band's keeps it: the band names the newest run's.
              showReason={runReasonText(run) !== runReasonText(newest)}
              onOpenSession={onOpenSession}
            />
          ))}
        </ul>
      ) : null}
    </li>
  )
}
