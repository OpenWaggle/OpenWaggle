import type { SessionId } from '@shared/types/brand'
import type { SessionPendingReport } from '@shared/types/session-pending-report'
import { ChevronRight, Clock, Lock, Mail, Play, SquareArrowOutUpRight } from 'lucide-react'
import { useId, useState } from 'react'
import { useSessionPendingReports } from '@/features/chat/hooks'
import { cn } from '@/shared/lib/cn'
import { api } from '@/shared/lib/ipc'
import { Button } from '@/shared/ui/Button'
import { useUIStore } from '@/shell/ui-store'

const SENT_AT_FORMAT: Intl.DateTimeFormatOptions = { dateStyle: 'medium', timeStyle: 'short' }

/** The sender's title, or what the row calls a Session that is gone from the catalog. */
function senderName(report: SessionPendingReport) {
  return report.sourceSessionTitle?.trim() || 'another Session'
}

/** First non-empty line of a report for the collapsed preview row. */
function previewLineOf(content: string) {
  const first = content
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.length > 0)
  return first ?? content.trim()
}

function statusCopy(running: boolean) {
  return running ? 'Read on next model request' : 'FYI · read on next run'
}

function trayTitle(count: number) {
  return `${count} pending FYI ${count === 1 ? 'report' : 'reports'}`
}

function PendingReportDetails({
  report,
  bodyId,
  onOpenSession,
}: {
  readonly report: SessionPendingReport
  readonly bodyId: string
  readonly onOpenSession: (sessionId: string) => void
}) {
  const sentAt = new Date(report.createdAt)
  return (
    <div className="flex flex-col gap-1.5 pl-5" id={bodyId}>
      <div
        className="max-h-48 overflow-y-auto whitespace-pre-wrap wrap-break-word text-xs leading-normal text-text-muted"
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
          onClick={() => onOpenSession(String(report.sourceSessionId))}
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
  expanded,
  onToggle,
  onOpenSession,
}: {
  readonly report: SessionPendingReport
  readonly expanded: boolean
  readonly onToggle: () => void
  readonly onOpenSession: (sessionId: string) => void
}) {
  const bodyId = useId()
  return (
    <li
      className="flex flex-col gap-1.5 rounded-lg border border-border bg-bg/60 px-2.5 py-2 pointer-coarse:px-2 pointer-coarse:py-1.5"
      data-qa="pending-report-row"
      data-report-id={report.reportId}
    >
      <Button
        aria-controls={expanded ? bodyId : undefined}
        aria-expanded={expanded}
        className="flex min-w-0 items-center gap-1.5 rounded-sm text-left text-xs leading-normal text-text-muted hover:text-text-primary"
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
        <span className="shrink-0 font-medium text-text-secondary">{senderName(report)}</span>
        {!expanded ? (
          <span className="min-w-0 flex-1 truncate">{previewLineOf(report.content)}</span>
        ) : null}
      </Button>
      {expanded ? (
        <PendingReportDetails bodyId={bodyId} onOpenSession={onOpenSession} report={report} />
      ) : null}
    </li>
  )
}

/**
 * Collapsible pinned bottom tray in the Hive panel showing pending FYI reports addressed to the
 * open Session that no model request has read yet (ADR 0059 amendment). Starts collapsed to a
 * single bar with a one-click "Wake to read" action when idle, and hides itself when empty.
 */
export function HivePendingReportsTray({
  sessionId,
  running,
  onOpenSession,
}: {
  readonly sessionId: SessionId
  /** The open Session currently has a live Run whose next model request will read the reports. */
  readonly running: boolean
  readonly onOpenSession: (sessionId: string) => void
}) {
  const reports = useSessionPendingReports(sessionId)
  const showToast = useUIStore((state) => state.showToast)
  const [trayOpen, setTrayOpen] = useState(false)
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [waking, setWaking] = useState(false)
  const listId = useId()

  if (reports.length === 0) return null

  async function handleWake() {
    setWaking(true)
    try {
      const result = await api.wakeSessionForPendingReports(sessionId)
      if (result.status === 'already-running') {
        showToast('This Session is already running and will read pending reports on its next turn.')
        return
      }
      if (result.status === 'refused') {
        showToast(`Couldn't wake Session: ${result.reason}`, 'error')
      }
    } catch (error) {
      showToast(error instanceof Error ? error.message : String(error), 'error')
    } finally {
      setWaking(false)
    }
  }

  return (
    <div
      className="shrink-0 border-t border-border bg-bg-secondary/40"
      data-qa="hive-pending-reports-tray"
    >
      <div className="flex items-center gap-2 px-3 py-2">
        <Button
          aria-controls={trayOpen ? listId : undefined}
          aria-expanded={trayOpen}
          className="flex min-w-0 flex-1 items-center gap-1.5 rounded-sm text-left text-xs font-medium text-text-primary hover:text-accent"
          data-qa="hive-pending-reports-toggle"
          onClick={() => setTrayOpen((open) => !open)}
          type="button"
          variant="unstyled"
        >
          <ChevronRight
            aria-hidden="true"
            className={cn(
              'size-3.5 shrink-0 text-text-tertiary transition-transform',
              trayOpen && 'rotate-90',
            )}
          />
          <Mail aria-hidden="true" className="size-3.5 shrink-0 text-accent" />
          <span className="truncate">{trayTitle(reports.length)}</span>
        </Button>
        {running ? null : (
          <Button
            data-qa="hive-pending-reports-wake"
            disabled={waking}
            leftIcon={<Play aria-hidden="true" className="size-3" />}
            onClick={() => void handleWake()}
            size="xs"
            variant="secondary"
          >
            {waking ? 'Waking…' : 'Wake to read'}
          </Button>
        )}
      </div>
      {trayOpen ? (
        <div className="flex flex-col gap-1.5 px-2.5 pb-2.5" id={listId}>
          <div className="flex items-center gap-1.5 px-0.5 text-xs text-text-tertiary">
            <Clock aria-hidden="true" className="size-3 shrink-0" />
            <span>{statusCopy(running)}</span>
          </div>
          <ul
            aria-label="Pending reports"
            className="flex max-h-56 flex-col gap-1.5 overflow-y-auto pointer-coarse:gap-2.5"
          >
            {reports.map((report) => (
              <PendingReportRow
                expanded={expandedId === report.reportId}
                key={report.reportId}
                onOpenSession={onOpenSession}
                onToggle={() =>
                  setExpandedId((current) => (current === report.reportId ? null : report.reportId))
                }
                report={report}
              />
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  )
}
