import { Context, type Effect } from 'effect'
import type { MemoryActivity } from '../domain/memory/memory-activity'

/**
 * The Session Host's own record of changes to notes, for Settings > Memory's local counts (#622
 * decision 18). It keeps the kind, the time and the note ID of each change, never note text, and
 * forgets what is older than the counts need.
 */
export interface MemoryActivityLogShape {
  readonly record: (activity: MemoryActivity) => Effect.Effect<void, Error>
  /**
   * Forgets the most recent `kind` recorded for each of `noteIds`, as when Settings > Memory
   * undoes a delete: the note was not deleted after all.
   */
  readonly forget: (
    kind: MemoryActivity['kind'],
    noteIds: readonly string[],
  ) => Effect.Effect<void, Error>
  /** Every change recorded at or after `since`, oldest first. */
  readonly since: (since: number) => Effect.Effect<readonly MemoryActivity[], Error>
}

/**
 * Optional: application code looks it up with `Effect.serviceOption`, so a runtime or test without
 * it records nothing and counts nothing.
 */
export class MemoryActivityLog extends Context.Service<MemoryActivityLog, MemoryActivityLogShape>()(
  '@openwaggle/MemoryActivityLog',
) {}
