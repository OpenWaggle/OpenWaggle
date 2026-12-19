import { matchBy } from '@diegogbrisa/ts-match'
import { TIME_UNIT } from '@shared/constants/time'
import type { ProviderUsageProblem, ProviderUsageReport } from '@shared/types/provider-usage'

const MS_PER_MINUTE = TIME_UNIT.ONE_MINUTE_MS
const MS_PER_HOUR = TIME_UNIT.MINUTES_PER_HOUR * MS_PER_MINUTE
const MS_PER_DAY = TIME_UNIT.HOURS_PER_DAY * MS_PER_HOUR

function clockTime(at: number) {
  return new Date(at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
}

function dayAndTime(at: number) {
  return new Date(at).toLocaleString(undefined, {
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
  })
}

/** "2 h 14 min", "45 min", "under a minute". */
function duration(ms: number) {
  const minutes = Math.ceil(ms / MS_PER_MINUTE)
  if (minutes < 1) return 'under a minute'
  const hours = Math.floor(minutes / TIME_UNIT.MINUTES_PER_HOUR)
  const rest = minutes % TIME_UNIT.MINUTES_PER_HOUR
  if (hours === 0) return `${String(rest)} min`
  return rest === 0 ? `${String(hours)} h` : `${String(hours)} h ${String(rest)} min`
}

/** When a window refills: "Resets in 2 h 14 min" within a day, else "Resets Mon 09:00". */
export function usageResetText(resetsAt: number | null, now: number) {
  if (resetsAt === null) return null
  const remaining = resetsAt - now
  if (remaining <= 0) return 'Resetting now'
  return remaining < MS_PER_DAY
    ? `Resets in ${duration(remaining)}`
    : `Resets ${dayAndTime(resetsAt)}`
}

/** "Updated just now", "Updated 3 min ago", "Updated 2 h ago". */
export function usageUpdatedText(updatedAt: number | null, now: number) {
  if (updatedAt === null) return null
  const age = Math.max(0, now - updatedAt)
  if (age < MS_PER_MINUTE) return 'Updated just now'
  if (age < MS_PER_HOUR) return `Updated ${String(Math.floor(age / MS_PER_MINUTE))} min ago`
  if (age < MS_PER_DAY) return `Updated ${String(Math.floor(age / MS_PER_HOUR))} h ago`
  return `Updated ${String(Math.floor(age / MS_PER_DAY))} d ago`
}

/**
 * Whole percents, rounded down: the tags' thresholds are whole too, so the text always agrees
 * with the tag. Rounding 99.6 up would read "100% used" beside "Near limit".
 */
export function usagePercentText(usedPercent: number) {
  return `${String(Math.floor(usedPercent))}% used`
}

/** What went wrong with the latest read, as a sentence for the person. */
export function usageProblemText(problem: ProviderUsageProblem, providerName: string) {
  return matchBy(problem, 'kind')
    .with(
      'rate-limited',
      ({ retryAt }) =>
        `${providerName} asked OpenWaggle to wait. It reads again after ${clockTime(retryAt)}.`,
    )
    .with(
      'sign-in-expired',
      () =>
        `The ${providerName} sign-in has expired. Send a message with it to renew the sign-in, or sign in again in Settings.`,
    )
    .with('not-allowed', () => `${providerName} does not let this sign-in read its usage.`)
    .with('signed-out', () => `Sign in to ${providerName} to see its usage.`)
    .with(
      'key-command',
      () => 'Your API key comes from a command, which OpenWaggle does not run to read usage.',
    )
    .with('unavailable', () => `Could not read usage from ${providerName}. Try Refresh.`)
    .with('no-reply-yet', () => `Shows after the next reply from ${providerName}.`)
    .exhaustive()
}

/** "Anthropic · Claude subscription"; the plan is left out when the provider does not name it. */
export function usageAccountText(report: ProviderUsageReport) {
  return report.planName ? `${report.providerName} · ${report.planName}` : report.providerName
}
