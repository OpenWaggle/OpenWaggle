import { Context, type Effect } from 'effect'

/** A `save_note` change's row: the Session whose conversation holds it, and its tool call. */
export interface NoteChangeRowId {
  readonly sessionId: string
  readonly toolCallId: string
}

/**
 * The Undos of `save_note` changes that stopped partway (#622 decision 20): for each change's row,
 * the IDs of the notes its Undo still had to write back. The notes alone cannot say an Undo
 * stopped: a full Undo whose notes then changed elsewhere leaves them the same way. So the row
 * offers Undo again only for a change this record names, and that Undo writes only these notes.
 */
export interface StoppedUndosStoreShape {
  /** The notes the row's Undo had left to write back, or undefined when none stopped partway. */
  readonly remaining: (row: NoteChangeRowId) => Effect.Effect<readonly string[] | undefined, Error>
  /** Records that the row's Undo stopped with `noteIds` still to write back. */
  readonly record: (row: NoteChangeRowId, noteIds: readonly string[]) => Effect.Effect<void, Error>
  /** Forgets the row's record: its Undo finished, or the change is undone or applied again. */
  readonly clear: (row: NoteChangeRowId) => Effect.Effect<void, Error>
  /** Forgets every record of a deleted Session. */
  readonly forgetSession: (sessionId: string) => Effect.Effect<void, Error>
}

/**
 * Optional: application code looks it up with `Effect.serviceOption`, so a runtime or test without
 * it reads an Undo that stopped partway as changed, and offers no Undo again.
 */
export class StoppedUndosStore extends Context.Service<StoppedUndosStore, StoppedUndosStoreShape>()(
  '@openwaggle/StoppedUndosStore',
) {}
