/** Status report types and their human-readable rendering. */

import { SCHEDULED_TASK_JITTER_TEXT } from '@shared/domain/scheduled-tasks/task-schedule'
import type { ScheduledTaskStatusSummary } from '@shared/types/scheduled-task'
import { cliWallClockTime } from './cli-wall-clock-time'
import { sanitizeTerminalText } from './terminal-text'

/** A field printed on one line; a line break in a title must not fake another status line. */
function singleLine(text: string) {
  return sanitizeTerminalText(text).replace(/\s*\n\s*/g, ' ')
}

const MILLISECONDS_PER_SECOND = 1_000
const SECONDS_PER_MINUTE = 60
const MINUTES_PER_HOUR = 60

export interface StatusActiveRun {
  readonly sessionId: string
  /** `null` when the Session's status could not be read. */
  readonly runId: string | null
  /** `null` when the Session could not be read; never a guessed value. */
  readonly title: string | null
  readonly projectPath: string | null
  readonly model: string
  readonly startedAt: number
  /** `null` when pending questions could not be listed. */
  readonly pendingQuestions: number | null
}

export type StatusReport =
  | { readonly version: string; readonly host: { readonly state: 'not-running' } }
  | {
      readonly version: string
      readonly host: {
        readonly state: 'upgrade-pending'
        readonly hostInstanceId: string
        readonly blockingRuns: number
      }
    }
  | {
      readonly version: string
      readonly host: {
        readonly state: 'running'
        readonly hostInstanceId: string
        readonly protocolRevision: number
        /**
         * The Host can no longer look up your user while this terminal can: it outlived the macOS
         * login it started in (ADR 0110). Absent when it was not checked: with an access
         * profile, or when the Host did not answer its status.
         */
        readonly stale?: boolean
      }
      readonly activeRuns: readonly StatusActiveRun[]
      /**
       * Enabled Scheduled tasks and when each fires next, so a Host running with no window is
       * never invisible (ADR 0057); `null` when they could not be listed.
       */
      readonly scheduledTasks?: readonly ScheduledTaskStatusSummary[] | null
    }

export type HostProbe =
  | { readonly state: 'not-running' }
  | {
      readonly state: 'upgrade-pending'
      readonly hostInstanceId: string
      readonly blockingRuns: number
    }
  | { readonly state: 'running'; readonly hostInstanceId: string; readonly revision: number }

export function formatDuration(milliseconds: number) {
  const seconds = Math.max(0, Math.floor(milliseconds / MILLISECONDS_PER_SECOND))
  if (seconds < SECONDS_PER_MINUTE) return `${seconds}s`
  const minutes = Math.floor(seconds / SECONDS_PER_MINUTE)
  if (minutes < MINUTES_PER_HOUR) return `${minutes}m`
  const hours = Math.floor(minutes / MINUTES_PER_HOUR)
  return `${hours}h ${minutes % MINUTES_PER_HOUR}m`
}

function waitingNote(pendingQuestions: number | null) {
  if (pendingQuestions === null) return ', pending questions unknown'
  if (pendingQuestions === 0) return ''
  return `, waiting for ${pendingQuestions === 1 ? 'an answer' : `${pendingQuestions} answers`}`
}

/** Hourly-or-slower tasks fire within ±5 minutes of their time (ADR 0057). */
function nextRun(task: ScheduledTaskStatusSummary) {
  if (task.nextRunAt === null) return 'none'
  return `${cliWallClockTime(task.nextRunAt)}${task.jittered ? ` (${SCHEDULED_TASK_JITTER_TEXT})` : ''}`
}

function scheduledTaskLines(tasks: readonly ScheduledTaskStatusSummary[] | null | undefined) {
  if (tasks === undefined) return []
  if (tasks === null) return ['Scheduled tasks: unknown']
  if (tasks.length === 0) return ['Scheduled tasks: none enabled']
  return [
    `Scheduled tasks: ${String(tasks.length)} enabled (they keep the Session Host running)`,
    ...tasks.map(
      (task) =>
        `  ${task.id}  ${singleLine(task.name)}  (${task.kind === 'heartbeat' ? 'Heartbeat' : 'Launch schedule'}, next ${nextRun(task)})`,
    ),
  ]
}

/** What `status` says about a stale Host (ADR 0110). */
export const STALE_HOST_TEXT =
  '  It still runs from a macOS login that has ended, so it can no longer look up your user: git, GitHub and stored accounts fail in its Runs. Run openwaggle host restart.'

export function formatStatusReport(report: StatusReport, now: number) {
  const lines = [`OpenWaggle ${report.version}`]
  if (report.host.state === 'not-running') {
    lines.push('Session Host: not running (it starts automatically when needed)')
    return lines.join('\n')
  }
  if (report.host.state === 'upgrade-pending') {
    const blocking = report.host.blockingRuns
    lines.push(
      `Session Host: running an older version; it hands over to this version once ${blocking === 0 ? 'it is idle' : `its ${blocking === 1 ? 'active Run ends' : `${blocking} active Runs end`}`}`,
    )
    return lines.join('\n')
  }
  lines.push(
    report.host.stale === true
      ? `Session Host: running, but stale\n${STALE_HOST_TEXT}`
      : 'Session Host: running',
  )
  const activeRuns = 'activeRuns' in report ? report.activeRuns : []
  lines.push(...scheduledTaskLines('scheduledTasks' in report ? report.scheduledTasks : undefined))
  if (activeRuns.length === 0) {
    lines.push('Active runs: none')
    return lines.join('\n')
  }
  lines.push(`Active runs: ${activeRuns.length}`)
  for (const run of activeRuns) {
    lines.push(
      `  ${run.sessionId}  ${run.title === null ? '(Session details unavailable)' : singleLine(run.title)}  (${singleLine(run.model)}, ${formatDuration(now - run.startedAt)}${waitingNote(run.pendingQuestions)})`,
    )
    const where = run.projectPath ? `  in ${singleLine(run.projectPath)}` : ''
    lines.push(`    Run ${run.runId ?? 'unknown'}${where}`)
  }
  return lines.join('\n')
}
