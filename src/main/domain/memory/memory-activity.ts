/**
 * The local counts Settings > Memory shows for the last 30 days (#622 decision 18): notes the
 * agent saved, saves undone in the conversation, and notes the person deleted or edited in
 * Settings. Each change is recorded by kind, time and note ID only, never by its text.
 */

export const MEMORY_ACTIVITY_KINDS = ['saved', 'undone', 'deleted', 'edited'] as const

export type MemoryActivityKind = (typeof MEMORY_ACTIVITY_KINDS)[number]

export interface MemoryActivity {
  readonly kind: MemoryActivityKind
  readonly at: number
  readonly noteId: string
}

/** How far back the counts reach. */
export const MEMORY_ACTIVITY_DAYS = 30
const MS_PER_DAY = 86_400_000

/** The first instant the counts include at `now`. */
export function memoryActivityWindowStart(now: number) {
  return now - MEMORY_ACTIVITY_DAYS * MS_PER_DAY
}

/** How many changes of each kind happened in the window. */
export function countMemoryActivity(activities: readonly MemoryActivity[], now: number) {
  const start = memoryActivityWindowStart(now)
  const counts: Record<MemoryActivityKind, number> = { saved: 0, undone: 0, deleted: 0, edited: 0 }
  for (const activity of activities) {
    if (activity.at >= start && activity.at <= now) counts[activity.kind] += 1
  }
  return { days: MEMORY_ACTIVITY_DAYS, ...counts }
}

/** The record without what is older than the window, so it never grows without bound. */
export function pruneMemoryActivity(activities: readonly MemoryActivity[], now: number) {
  const start = memoryActivityWindowStart(now)
  return activities.filter((activity) => activity.at >= start)
}

/**
 * The record without the most recent `kind` of each of `noteIds`: a change the person took back,
 * such as a delete they undid.
 */
export function forgetMemoryActivity(
  activities: readonly MemoryActivity[],
  kind: MemoryActivityKind,
  noteIds: readonly string[],
) {
  const waiting = new Set(noteIds)
  const kept: MemoryActivity[] = []
  for (let index = activities.length - 1; index >= 0; index -= 1) {
    const activity = activities[index]
    if (!activity) continue
    if (activity.kind === kind && waiting.has(activity.noteId)) {
      waiting.delete(activity.noteId)
      continue
    }
    kept.push(activity)
  }
  return kept.reverse()
}
