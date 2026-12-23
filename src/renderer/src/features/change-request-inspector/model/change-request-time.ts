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

export function inspectorTime(epochMs: number, now: number) {
  const date = new Date(epochMs)
  const today = new Date(now)
  const label = sameDay(date, today)
    ? TIME.format(date)
    : date.getFullYear() === today.getFullYear()
      ? DAY.format(date)
      : DATE.format(date)
  return { label, title: FULL.format(date), iso: date.toISOString() }
}

/** The clock time a rate-limited read may be tried again. */
export function retryTime(epochMs: number) {
  return TIME.format(new Date(epochMs))
}
