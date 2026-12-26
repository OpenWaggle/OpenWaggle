import { formatRelativeTime } from '@/shared/lib/format'

/*
 * A time in the inspector: the clock time for today, the day for this year, the full date
 * otherwise, with the whole date and time as its title.
 */

const TIME = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' })
const DAY = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' })
const DATE = new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
const FULL = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })

function sameDay(left: Date, right: Date) {
  return (
    left.getFullYear() === right.getFullYear() &&
    left.getMonth() === right.getMonth() &&
    left.getDate() === right.getDate()
  )
}

interface InspectorTime {
  readonly label: string
  /** The whole date and time; absent for an unknown time. */
  readonly title: string | undefined
  /** For `<time dateTime>`; absent for an unknown time. */
  readonly iso: string | undefined
}

/** A host's empty or unreadable date reads "Unknown time", with no machine-readable time. */
export function inspectorTime(epochMs: number, now: number) {
  const date = new Date(epochMs)
  // NaN, or beyond the range a Date holds: `toISOString` would throw.
  if (Number.isNaN(date.getTime())) {
    const unknown: InspectorTime = { label: 'Unknown time', title: undefined, iso: undefined }
    return unknown
  }
  const today = new Date(now)
  const label = sameDay(date, today)
    ? TIME.format(date)
    : date.getFullYear() === today.getFullYear()
      ? DAY.format(date)
      : DATE.format(date)
  const known: InspectorTime = { label, title: FULL.format(date), iso: date.toISOString() }
  return known
}

/** The same time as an age ("3h ago"), as the Pull requests page shows it, with the same title. */
export function relativeInspectorTime(epochMs: number, now: number) {
  const time = inspectorTime(epochMs, now)
  if (time.iso === undefined) return time
  const relative: InspectorTime = { ...time, label: formatRelativeTime(epochMs, now) }
  return relative
}

/**
 * When a rate-limited read may be tried again: the host's own time, else once the read it
 * answered goes stale (`staleMs` after `readAt`).
 */
export function rateLimitEndsAt(
  failure: { readonly retryAt?: number },
  readAt: number,
  staleMs: number,
) {
  return failure.retryAt ?? readAt + staleMs
}

/** The clock time a rate-limited read may be tried again. */
export function retryTime(epochMs: number) {
  return TIME.format(new Date(epochMs))
}
