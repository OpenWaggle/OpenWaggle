/**
 * What the Session Host accepts from Settings > Memory's import (#622 slice 16): the file to split
 * into draft notes, and the notes to import. The Host checks each note with Memory's own rules;
 * these only bound the shapes.
 */
import { Schema, SchemaCheck } from '@shared/schema'

const MAX_PATH_LENGTH = 4096
const MAX_NAME_LENGTH = 255
/** "Hermes MEMORY.md (profile <name>)", a profile name being a folder name. */
const MAX_ORIGIN_LENGTH = 512
/** A chosen file's text; the window refuses a larger file before it is sent. */
const MAX_FILE_TEXT_LENGTH = 1024 * 1024
/** A note's text and details are bounded by Memory's own rules; this only stops a runaway value. */
const MAX_NOTE_FIELD_LENGTH = 20_000
/** More notes than any memory file splits into; a longer list is refused. */
const MAX_NOTES_PER_IMPORT = 2000

const nonEmpty = (max: number) =>
  Schema.String.pipe(
    Schema.check(SchemaCheck.minLength(1)),
    Schema.check(SchemaCheck.maxLength(max)),
  )
const noteFieldSchema = Schema.String.pipe(
  Schema.check(SchemaCheck.maxLength(MAX_NOTE_FIELD_LENGTH)),
)

export const memoryImportPreviewRequestSchema = Schema.Union([
  Schema.Struct({ kind: Schema.Literal('found'), path: nonEmpty(MAX_PATH_LENGTH) }),
  Schema.Struct({
    kind: Schema.Literal('chosen'),
    name: nonEmpty(MAX_NAME_LENGTH),
    text: Schema.String.pipe(Schema.check(SchemaCheck.maxLength(MAX_FILE_TEXT_LENGTH))),
  }),
])

export const memoryNotesImportRequestSchema = Schema.Struct({
  origin: nonEmpty(MAX_ORIGIN_LENGTH),
  notes: Schema.Array(
    Schema.Struct({ text: noteFieldSchema, details: Schema.optionalKey(noteFieldSchema) }),
  ).pipe(
    Schema.check(SchemaCheck.minItems(1)),
    Schema.check(SchemaCheck.maxItems(MAX_NOTES_PER_IMPORT)),
  ),
})
