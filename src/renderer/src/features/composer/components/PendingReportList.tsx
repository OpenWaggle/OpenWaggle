import type { SessionPendingReport } from '@shared/types/session-pending-report'
import { useNavigate } from '@tanstack/react-router'
import { ChevronRight, Clock, Lock, Mail, SquareArrowOutUpRight } from 'lucide-react'
import { useId, useState } from 'react'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import { firstLineOf } from '../lib/first-line'

const SENT_AT_FORMAT: Intl.DateTimeFormatOptions = { dateStyle: 'medium', timeStyle: 'short' }

/** The sender's title, or what the row calls a Session that is gone from the catalog. */
function senderName(report: SessionPendingReport) {
  return report.sourceSessionTitle?.trim() || 'another Session'
}

/**
 * A report waits for a model request to read it: the next one of the Run in progress, or the
 * first of the next Run while the Session is idle.
 */
function waitingLabel(running: boolean) {
  return running ? 'Waiting for the next model request' : 'Waiting for the next run'
}

function PendingReportDetails({
  report,
  bodyId,
}: {
  readonly report: SessionPendingReport
  readonly bodyId: string
}) {
  const navigate = useNavigate()
  const sentAt = new Date(report.createdAt)
  return (
    <div className="flex flex-col gap-1.5 pl-5" id={bodyId}>
      <div
        className="max-h-54 overflow-y-auto whitespace-pre-wrap wrap-break-word text-xs leading-normal text-text-muted"
        data-qa="pending-report-text"
      >
        {report.content}
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-text-tertiary">
        <span>
          Sent{' '}
          <time dateTime={sentAt.toISOString()}>
            {sentAt.toLocaleString(undefined, SENT_AT_FORMAT)}
          </time>
        </span>
        <Button
          leftIcon={<SquareArrowOutUpRight aria-hidden="true" className="size-3" />}
          onClick={() => {
            void navigate({
              to: '/sessions/$sessionId',
              params: { sessionId: String(report.sourceSessionId) },
            })
          }}
          size="xs"
          variant="ghost"
        >
          Open {senderName(report)}
        </Button>
        <span className="flex items-center gap-1">
          <Lock aria-hidden="true" className="size-3 shrink-0" />
          Read-only: it belongs to the sender
        </span>
      </div>
    </div>
  )
}

function PendingReportRow({
  report,
  running,
  expanded,
  onToggle,
}: {
  readonly report: SessionPendingReport
  readonly running: boolean
  readonly expanded: boolean
  readonly onToggle: () => void
}) {
  const bodyId = useId()
  return (
    <li
      className="flex flex-col gap-1.5 rounded-lg bg-bg/50 px-2.5 py-2 pointer-coarse:px-1 pointer-coarse:py-1"
      data-qa="pending-report-row"
      data-report-id={report.reportId}
    >
      <Button
        aria-controls={expanded ? bodyId : undefined}
        aria-expanded={expanded}
        className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 rounded-sm text-left text-xs leading-normal text-text-muted hover:text-text-primary"
        onClick={onToggle}
        type="button"
        variant="unstyled"
      >
        <ChevronRight
          aria-hidden="true"
          className={cn(
            'size-3 shrink-0 text-text-tertiary transition-transform',
            expanded && 'rotate-90',
          )}
        />
        <Mail aria-hidden="true" className="size-3 shrink-0 text-accent" />
        <span className="shrink-0 text-text-tertiary">
          Report from <span className="font-medium text-text-secondary">{senderName(report)}</span>
        </span>
        <span className="min-w-0 flex-1 basis-24 truncate">{firstLineOf(report.content)}</span>
        <span className="flex shrink-0 items-center gap-1 text-text-tertiary">
          <Clock aria-hidden="true" className="size-3 shrink-0" />
          {waitingLabel(running)}
        </span>
      </Button>
      {expanded ? <PendingReportDetails bodyId={bodyId} report={report} /> : null}
    </li>
  )
}

/**
 * Reports other Sessions sent to this one that no model request has read yet, above its queued
 * messages. A row is read-only: the report belongs to its sender, so it has no edit or remove.
 * Opening a row shows the whole report, when it was sent and its sender. Once a model request
 * reads it, the row goes.
 */
export function PendingReportList({
  reports,
  running,
}: {
  readonly reports: readonly SessionPendingReport[]
  /** The Session has a Run in progress, whose next model request reads them. */
  readonly running: boolean
}) {
  // One report open at a time, as one queued message is.
  const [expandedId, setExpandedId] = useState<string | null>(null)
  if (reports.length === 0) return null
  return (
    <ul aria-label="Pending reports" className="flex flex-col gap-1 pointer-coarse:gap-3">
      {reports.map((report) => (
        <PendingReportRow
          expanded={expandedId === report.reportId}
          key={report.reportId}
          onToggle={() =>
            setExpandedId((current) => (current === report.reportId ? null : report.reportId))
          }
          report={report}
          running={running}
        />
      ))}
    </ul>
  )
}
