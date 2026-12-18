import { Context, type Effect } from 'effect'

/**
 * The notes a correction replaced (#622 decision 23), by ID only, never their text: a save row
 * whose note went that way reads "Replaced" rather than "Undone". The provider cannot say why a
 * note is gone, so the Session Host keeps this beside it. A note saved again, as when Undo of the
 * correction brings it back, leaves the record.
 */
export interface ReplacedNotesStoreShape {
  /** Records that a correction replaced `noteIds`. */
  readonly add: (noteIds: readonly string[]) => Effect.Effect<void, Error>
  /** Forgets `noteIds`, which are back in their store. */
  readonly remove: (noteIds: readonly string[]) => Effect.Effect<void, Error>
  /** Which of `noteIds` a correction replaced. */
  readonly which: (noteIds: readonly string[]) => Effect.Effect<ReadonlySet<string>, Error>
}

/**
 * Optional: application code looks it up with `Effect.serviceOption`, so a runtime or test without
 * it calls every missing note undone, as before it was kept.
 */
export class ReplacedNotesStore extends Context.Service<
  ReplacedNotesStore,
  ReplacedNotesStoreShape
>()('@openwaggle/ReplacedNotesStore') {}
