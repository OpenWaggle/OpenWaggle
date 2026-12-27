/**
 * The update a Run delivers when the notes its Session reads changed after the Session was shown
 * them (#622 decision 3): in another Session or in Settings. It compares what the Session was
 * shown with the notes now, so an update a failed Run never delivered is still there for the next
 * Run, and a delivered one is recorded once. A Session's own saves are recorded as it makes them,
 * so they never come back to it. Never fails: without the record a Run gets no update.
 */
import type { NoteChangeEntry, NotesChangedUpdate } from '@shared/types/memory'
import * as Effect from 'effect/Effect'
import { isKeptPage, openingDetails } from '../../domain/memory/always-loaded-limit'
import {
  applyNoteChanges,
  hasNoteChanges,
  type NoteChanges,
  noteChanges,
  noteUpdateText,
  type OwnNoteWrite,
  recordOwnWrite,
  type ScopedNote,
} from '../../domain/memory/note-changes'
import type { NoteScope } from '../../domain/memory/note'
import { createLogger } from '../../logger'
import { sha256 } from '../../adapters/platform/hashing'
import type { PendingMemoryUpdate } from '../../ports/agent-kernel-memory'
import type { SeenNotesRecord, SeenNotesStoreShape } from '../../ports/seen-notes-store'

const logger = createLogger('memory')

const UPDATE_ID_PREFIX = 'nu_'
const UPDATE_ID_HEX_LENGTH = 32

export interface NoteUpdatesInput {
  readonly sessionId: string
  /** The notes the Run's Session would open with now, from every set the Run reads. */
  readonly current: readonly ScopedNote[]
  readonly store: SeenNotesStoreShape
}

export interface RunNoteUpdates {
  readonly pendingUpdates: readonly PendingMemoryUpdate[]
  readonly onPendingUpdatesDelivered?: (updateIds: readonly string[]) => void
}

/** What the update shows of a note: its text, and a page's own text. */
function shownContent({ scope, note }: ScopedNote) {
  const details = openingDetails(note)
  return [scope, note.id, note.text, ...(details === undefined ? [] : [details])]
}

/** Stable while the change is pending: the same Session, revision and change give the same ID. */
function updateIdOf(sessionId: string, revision: number, changes: NoteChanges) {
  const fingerprint = JSON.stringify([
    sessionId,
    revision,
    changes.added.map(shownContent),
    changes.changed.map(shownContent),
    changes.removed.map(({ scope, id }) => [scope, id]),
  ])
  const hash = sha256(fingerprint, 'hex')
  return `${UPDATE_ID_PREFIX}${hash.slice(0, UPDATE_ID_HEX_LENGTH)}`
}

function entryOf({ scope, note }: ScopedNote) {
  let origin: NoteChangeEntry['origin'] = { kind: 'unknown' }
  if (note.sourceSessionId !== undefined) {
    origin = { kind: 'session', sessionId: note.sourceSessionId }
  }
  // A kept page changes where the person keeps it, never on the Memory page.
  if (note.generatedBy === 'user' && !isKeptPage(note)) origin = { kind: 'settings' }
  const entry: NoteChangeEntry = { noteId: note.id, scope: scope.kind, text: note.text, origin }
  return entry
}

function updateDetails(updateId: string, changes: NoteChanges) {
  const details: NotesChangedUpdate = {
    kind: 'notes-changed',
    updateId,
    added: changes.added.map(entryOf),
    changed: changes.changed.map((change) => ({
      ...entryOf(change),
      previousText: change.previousText,
    })),
    removed: changes.removed.map((note) => ({
      noteId: note.id,
      scope: note.scope.kind,
      text: note.text,
      origin: { kind: 'unknown' },
    })),
    counts: {
      added: changes.added.length,
      changed: changes.changed.length,
      removed: changes.removed.length,
    },
  }
  return details
}

function nextRecord(current: SeenNotesRecord | undefined, notes: SeenNotesRecord['notes']) {
  const record: SeenNotesRecord = { revision: (current?.revision ?? 0) + 1, notes }
  return record
}

function logFailure(message: string, sessionId: string) {
  return (error: Error) =>
    Effect.sync(() => logger.warn(message, { sessionId, error: error.message }))
}

/** Records that the Session was shown `changes`: delivered to it, or in its new opening. */
function recordDelivered(input: NoteUpdatesInput, changes: NoteChanges) {
  return input.store
    .update(input.sessionId, (current) =>
      nextRecord(current, applyNoteChanges(current?.notes ?? [], changes)),
    )
    .pipe(
      Effect.asVoid,
      Effect.catch(logFailure('A delivered note update could not be recorded', input.sessionId)),
    )
}

/** The Run's pending update, at most one: every change since the Session was last shown its notes. */
export function prepareNoteUpdates(input: NoteUpdatesInput) {
  return Effect.gen(function* () {
    const none: RunNoteUpdates = { pendingUpdates: [] }
    const record = yield* input.store.read(input.sessionId).pipe(
      Effect.map((value) => ({ ok: true, value }) as const),
      Effect.catch((error) =>
        logFailure(
          'Could not read which notes a Session was shown',
          input.sessionId,
        )(error).pipe(Effect.as({ ok: false } as const)),
      ),
    )
    if (!record.ok) return none
    const changes = noteChanges(record.value?.notes ?? [], input.current)
    if (!hasNoteChanges(changes)) return none
    const updateId = updateIdOf(input.sessionId, record.value?.revision ?? 0, changes)
    let delivered = false
    const updates: RunNoteUpdates = {
      pendingUpdates: [
        { updateId, text: noteUpdateText(changes), details: updateDetails(updateId, changes) },
      ],
      onPendingUpdatesDelivered: (updateIds) => {
        if (delivered || !updateIds.includes(updateId)) return
        delivered = true
        void Effect.runPromise(recordDelivered(input, changes))
      },
    }
    return updates
  })
}

/** Records a write the Session made itself, so it never comes back to it as an update. */
export function recordOwnNoteWrite(
  store: SeenNotesStoreShape,
  sessionId: string,
  scope: NoteScope,
  write: OwnNoteWrite,
) {
  return store
    .update(sessionId, (current) =>
      nextRecord(current, recordOwnWrite(current?.notes ?? [], scope, write)),
    )
    .pipe(
      Effect.asVoid,
      Effect.catch(logFailure("A Session's own note save could not be recorded", sessionId)),
    )
}
