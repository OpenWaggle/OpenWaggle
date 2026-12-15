import { Context, type Effect } from 'effect'
import type { SeenNote } from '../domain/memory/note-changes'

/**
 * The notes one Session was shown: its opening plus every update it received since, and its own
 * saves (#622 decision 3). A Run compares them with the notes now to find the update it delivers.
 * `revision` grows with every change, so an update made from one revision has its own ID.
 */
export interface SeenNotesRecord {
  readonly revision: number
  readonly notes: readonly SeenNote[]
}

export interface SeenNotesStoreShape {
  /** Undefined for a Session that was never shown notes. */
  readonly read: (sessionId: string) => Effect.Effect<SeenNotesRecord | undefined, Error>
  /** Changes one Session's record. Changes to the same Session run one at a time, in order. */
  readonly update: (
    sessionId: string,
    change: (current: SeenNotesRecord | undefined) => SeenNotesRecord,
  ) => Effect.Effect<SeenNotesRecord, Error>
  /**
   * Forgets a deleted Session's record, after any change already asked for. A Session with none
   * is fine.
   */
  readonly remove: (sessionId: string) => Effect.Effect<void, Error>
}

/**
 * Where the Host keeps what each Session was shown. Optional: a runtime or test without it gives
 * its Runs Memory without live updates.
 */
export class SeenNotesStore extends Context.Service<SeenNotesStore, SeenNotesStoreShape>()(
  '@openwaggle/SeenNotesStore',
) {}
