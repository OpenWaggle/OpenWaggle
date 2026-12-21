/**
 * Memory's shapes as they cross a boundary (#622): the markers a Session's transcript shows, and
 * the `save_note` change a row's Undo or Restore names. A marker is read back from a Pi session
 * file, and a change from the window, so both are decoded rather than trusted.
 */
import { Schema } from '@shared/schema'
import { NOTE_LOAD_KINDS, NOTE_SECRET_KINDS } from '@shared/constants/memory'
import type {
  LoadedNoteEntry,
  MemoryOpeningSetCount,
  MemoryTranscriptMarker,
  NoteChange,
  NoteRecord,
  NotesChangedUpdate,
  NoteChangeReference,
  RevertNoteChangeInput,
  SaveNoteToolDetails,
  SearchedNotesToolDetails,
} from '@shared/types/memory'

const noteScopeKindSchema = Schema.Literals(['personal', 'project'])

export const loadedNoteEntrySchema: Schema.Codec<LoadedNoteEntry> = Schema.Struct({
  scope: noteScopeKindSchema,
  noteId: Schema.String,
  text: Schema.String,
})

export const memoryOpeningSetCountSchema: Schema.Codec<MemoryOpeningSetCount> = Schema.Struct({
  scope: noteScopeKindSchema,
  loaded: Schema.Number,
  overLimit: Schema.Number,
})

const noteChangeOriginSchema = Schema.Union([
  Schema.Struct({ kind: Schema.Literal('session'), sessionId: Schema.String }),
  Schema.Struct({ kind: Schema.Literal('settings') }),
  Schema.Struct({ kind: Schema.Literal('unknown') }),
])

const noteChangeEntrySchema = Schema.Struct({
  noteId: Schema.String,
  scope: noteScopeKindSchema,
  text: Schema.String,
  origin: noteChangeOriginSchema,
})

export const notesChangedUpdateSchema: Schema.Codec<NotesChangedUpdate> = Schema.Struct({
  kind: Schema.Literal('notes-changed'),
  updateId: Schema.String,
  added: Schema.Array(noteChangeEntrySchema),
  changed: Schema.Array(
    Schema.Struct({ ...noteChangeEntrySchema.fields, previousText: Schema.String }),
  ),
  removed: Schema.Array(noteChangeEntrySchema),
  counts: Schema.Struct({ added: Schema.Number, changed: Schema.Number, removed: Schema.Number }),
})

export const memoryTranscriptMarkerSchema: Schema.Codec<MemoryTranscriptMarker> = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal('loaded'),
    notes: Schema.Array(loadedNoteEntrySchema),
    sets: Schema.Array(memoryOpeningSetCountSchema),
  }),
  Schema.Struct({
    kind: Schema.Literal('changed'),
    updates: Schema.Array(notesChangedUpdateSchema),
  }),
  Schema.Struct({
    kind: Schema.Literal('unavailable'),
    reason: Schema.String,
    openingKept: Schema.Boolean,
  }),
])

export const noteRecordSchema: Schema.Codec<NoteRecord> = Schema.Struct({
  id: Schema.String,
  environmentId: Schema.String,
  text: Schema.String,
  details: Schema.optionalKey(Schema.String),
  load: Schema.Literals(NOTE_LOAD_KINDS),
  expiresAt: Schema.optionalKey(Schema.Number),
  sourceSessionId: Schema.optionalKey(Schema.String),
  importedFrom: Schema.optionalKey(Schema.String),
  createdAt: Schema.Number,
  updatedAt: Schema.Number,
  generatedBy: Schema.Literals(['agent', 'user']),
  confirmedByUserAt: Schema.optionalKey(Schema.Number),
  providerKey: Schema.optionalKey(Schema.String),
  readOnly: Schema.optionalKey(Schema.Literal(true)),
  folder: Schema.optionalKey(Schema.String),
  openUrl: Schema.optionalKey(Schema.String),
  shortened: Schema.optionalKey(Schema.Literal(true)),
})

const savedNoteSchema = Schema.Struct({
  kind: Schema.Literal('saved'),
  scope: noteScopeKindSchema,
  noteId: Schema.String,
  text: Schema.String,
  load: Schema.Literals(NOTE_LOAD_KINDS),
  expiresAt: Schema.optionalKey(Schema.Number),
  replaced: Schema.optionalKey(Schema.Array(noteRecordSchema)),
  confirmedByUser: Schema.optionalKey(Schema.Literal(true)),
  editedByUser: Schema.optionalKey(Schema.Literal(true)),
  removedSecrets: Schema.optionalKey(Schema.Array(Schema.Literals(NOTE_SECRET_KINDS))),
  note: Schema.optionalKey(noteRecordSchema),
})

const removedNotesSchema = Schema.Struct({
  kind: Schema.Literal('removed'),
  scope: noteScopeKindSchema,
  notes: Schema.Array(noteRecordSchema),
  confirmedByUser: Schema.optionalKey(Schema.Literal(true)),
})

/** A change a row can undo or restore: a save, a correction or a removal. */
export const noteChangeSchema: Schema.Codec<NoteChange> = Schema.Union([
  savedNoteSchema,
  removedNotesSchema,
])

export const saveNoteToolDetailsSchema: Schema.Codec<SaveNoteToolDetails> = Schema.Union([
  savedNoteSchema,
  Schema.Struct({
    kind: Schema.Literal('declined'),
    change: Schema.Literals(['save', 'remove']),
    scope: noteScopeKindSchema,
    text: Schema.String,
    noteIds: Schema.optionalKey(Schema.Array(Schema.String)),
  }),
  removedNotesSchema,
])

export const searchedNotesToolDetailsSchema: Schema.Codec<SearchedNotesToolDetails> = Schema.Struct(
  {
    kind: Schema.Literal('searched'),
    query: Schema.String,
    notes: Schema.Array(
      Schema.Struct({
        scope: noteScopeKindSchema,
        noteId: Schema.String,
        text: Schema.String,
        load: Schema.Literals(NOTE_LOAD_KINDS),
        sourceSessionId: Schema.optionalKey(Schema.String),
        providerKey: Schema.optionalKey(Schema.String),
        readOnly: Schema.optionalKey(Schema.Literal(true)),
        passage: Schema.optionalKey(Schema.String),
      }),
    ),
  },
)

export const revertNoteChangeInputSchema: Schema.Codec<RevertNoteChangeInput> = Schema.Struct({
  sessionId: Schema.String,
  toolCallId: Schema.String,
  change: noteChangeSchema,
  action: Schema.Literals(['undo', 'restore']),
})

export const noteChangeReferenceSchema: Schema.Codec<NoteChangeReference> = Schema.Struct({
  sessionId: Schema.String,
  toolCallId: Schema.String,
  change: noteChangeSchema,
})
