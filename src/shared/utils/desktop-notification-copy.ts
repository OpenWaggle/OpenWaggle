import type { AgentLoopUsageLimitPause } from '../types/agent-loop-interaction'
import type { DesktopNotificationReason } from '../types/desktop-notification'

/** A preview is one line: enough to recognise the request or reply, never a transcript. */
export const DESKTOP_NOTIFICATION_PREVIEW_MAX_LENGTH = 160

/** The app's own words for what happened, the body of a Desktop notification. */
export const DESKTOP_NOTIFICATION_BODIES: Readonly<Record<DesktopNotificationReason, string>> = {
  'awaiting-approval': 'Waiting for your approval',
  'awaiting-answer': 'Waiting for your answer',
  stuck: 'Stuck — no agent will pick it up',
  completed: 'Ready to read',
  failed: 'Run failed',
  'interaction-timeout': 'Stopped waiting for your answer',
  'host-loss': 'Interrupted — can be resumed',
  'agent-error': 'Agent error',
  'scheduled-task-attention': 'Scheduled task needs attention',
  // The grouped usage-limit notice names its waiting Sessions instead (ADR 0092).
  'usage-limit': 'Waiting for you to pick a model',
}

/** The last path segment, as the sidebar names a project without a display name. */
export function projectNameFromPath(projectPath: string) {
  const segments = projectPath.split(/[\\/]+/).filter((segment) => segment.length > 0)
  return segments.at(-1) ?? projectPath
}

/** `Fix login race · OpenWaggle`, and for a Worker `· Worker of ⟨parent⟩`. */
export function desktopNotificationTitle(input: {
  readonly title: string
  readonly projectName?: string | null
  readonly parentTitle?: string | null
}) {
  const parts = [input.title.trim() || 'Untitled session']
  if (input.projectName) parts.push(input.projectName)
  if (input.parentTitle) parts.push(`Worker of ${input.parentTitle}`)
  return parts.join(' · ')
}

/** The first non-empty line, collapsed and cut to one preview line. */
export function desktopNotificationPreview(text: string | null | undefined) {
  if (!text) return undefined
  const line = text
    .split('\n')
    .map((candidate) => candidate.replace(/\s+/g, ' ').trim())
    .find((candidate) => candidate.length > 0)
  if (!line) return undefined
  return line.length > DESKTOP_NOTIFICATION_PREVIEW_MAX_LENGTH
    ? `${line.slice(0, DESKTOP_NOTIFICATION_PREVIEW_MAX_LENGTH - 1)}…`
    : line
}

// The grouped notice of a usage-limit pause (ADR 0092), in the app's card and the notification.

/** "OpenAI limit reached" or "OpenAI credits ran out". */
export function usageLimitHeadline(input: {
  readonly limit: AgentLoopUsageLimitPause['limit']
  readonly providerName: string
}) {
  return input.limit === 'insufficient-credits'
    ? `${input.providerName} credits ran out`
    : `${input.providerName} limit reached`
}

const DAY_MS = 86_400_000
/** From this many days on, a weekday alone could mean this week, so the date is named too. */
const DAYS_A_WEEKDAY_NAMES = 7

/**
 * When a limit resets, in the reader's clock: "14:32" today, "Mon 14:32" on a later day, and with
 * the date from a week on, where a weekday alone could mean this week: "Mon 4 Jan, 14:32" (#735).
 * `usageLimitRetryTime` (`chat-status-row-model.ts`) is a copy a test pins to this one.
 */
export function formatUsageLimitReset(at: number, now: number) {
  const reset = new Date(at)
  const days = Math.round(
    (new Date(at).setHours(0, 0, 0, 0) - new Date(now).setHours(0, 0, 0, 0)) / DAY_MS,
  )
  // The locale joins the day and the time: "Mon 14:32", "Mo., 14:32", "14:32 (月)".
  return reset.toLocaleString([], {
    weekday: days === 0 ? undefined : 'short',
    day: Math.abs(days) >= DAYS_A_WEEKDAY_NAMES ? 'numeric' : undefined,
    month: Math.abs(days) >= DAYS_A_WEEKDAY_NAMES ? 'short' : undefined,
    hour: '2-digit',
    minute: '2-digit',
  })
}

/**
 * The grouped notice for one provider's limit, in two parts: "OpenAI limit reached, resets 14:32"
 * and "3 Sessions waiting". `text` joins them: "OpenAI limit reached, resets 14:32: 3 Sessions
 * waiting". With `resumesAt`, when the Runs resume by themselves (#735): "3 Sessions waiting,
 * resuming at 14:32".
 */
export function usageLimitNotice(input: {
  readonly limit: AgentLoopUsageLimitPause['limit']
  readonly providerName: string
  readonly resetsAt?: number
  readonly resumesAt?: number
  readonly waitingSessions: number
  readonly now: number
}) {
  const resets =
    input.resetsAt === undefined
      ? ''
      : `, resets ${formatUsageLimitReset(input.resetsAt, input.now)}`
  const headline = `${usageLimitHeadline(input)}${resets}`
  const sessions =
    input.waitingSessions === 1 ? '1 Session waiting' : `${input.waitingSessions} Sessions waiting`
  const waiting =
    input.resumesAt === undefined
      ? sessions
      : `${sessions}, resuming at ${formatUsageLimitReset(input.resumesAt, input.now)}`
  return { headline, waiting, text: `${headline}: ${waiting}` }
}
