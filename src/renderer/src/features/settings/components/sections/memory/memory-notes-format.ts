import type { MemoryNotesScope } from '@shared/types/memory-notes-page'

const PERSONAL_VALUE = 'personal'
const PROJECT_PREFIX = 'project:'
const DATE_PART_WIDTH = 2
const UNTIL_FORMAT = new Intl.DateTimeFormat(undefined, {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
})

/** The scope picker's value for a scope. */
export function scopeValue(scope: MemoryNotesScope) {
  return scope.kind === 'personal' ? PERSONAL_VALUE : `${PROJECT_PREFIX}${scope.projectPath}`
}

/** The scope a picker value names. */
export function scopeFromValue(value: string) {
  const scope: MemoryNotesScope = value.startsWith(PROJECT_PREFIX)
    ? { kind: 'project', projectPath: value.slice(PROJECT_PREFIX.length) }
    : { kind: 'personal' }
  return scope
}

/**
 * The last day a note applies. A note given a date lasts through that day, so its expiry is the
 * first instant of the next one; the day before that instant is the one the person chose.
 */
function lastDay(expiresAt: number) {
  return new Date(expiresAt - 1)
}

/** "Until 10 Jan 2027", the badge of a note with an end. */
export function untilLabel(expiresAt: number) {
  return `Until ${UNTIL_FORMAT.format(lastDay(expiresAt))}`
}

/** The note's last day as a date input's value, in this computer's time zone. */
export function untilInputValue(expiresAt: number | undefined) {
  if (expiresAt === undefined) return ''
  const day = lastDay(expiresAt)
  const pad = (value: number) => String(value).padStart(DATE_PART_WIDTH, '0')
  return `${String(day.getFullYear())}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}`
}
