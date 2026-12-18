/**
 * What the Session Host accepts from Settings > Memory (#622 decision 20): the set of notes to
 * show, and each change the page asks for. The Host checks the note itself (its text, details and
 * `until`) with Memory's own rules; these only bound the shapes.
 */
import { MEMORY_PROVIDER_CHOICES, NOTE_LOAD_KINDS } from '@shared/constants/memory'
import { Schema, SchemaCheck } from '@shared/schema'

const MAX_PATH_LENGTH = 4096
const MAX_ID_LENGTH = 128
/** A note's text and details are bounded by Memory's own rules; these only stop a runaway value. */
const MAX_TEXT_LENGTH = 20_000
/** More notes than one page deletes or restores at once; a longer list is refused. */
const MAX_NOTES_PER_COMMAND = 1000

const pathSchema = Schema.String.pipe(
  Schema.check(SchemaCheck.minLength(1)),
  Schema.check(SchemaCheck.maxLength(MAX_PATH_LENGTH)),
)
const idSchema = Schema.String.pipe(
  Schema.check(SchemaCheck.minLength(1)),
  Schema.check(SchemaCheck.maxLength(MAX_ID_LENGTH)),
)
const textSchema = Schema.String.pipe(Schema.check(SchemaCheck.maxLength(MAX_TEXT_LENGTH)))

export const memoryNotesScopeSchema = Schema.Union([
  Schema.Struct({ kind: Schema.Literal('personal') }),
  Schema.Struct({ kind: Schema.Literal('project'), projectPath: pathSchema }),
])

const noteLoadSchema = Schema.Literals(NOTE_LOAD_KINDS)

const noteRecordSchema = Schema.Struct({
  id: idSchema,
  environmentId: idSchema,
  text: textSchema,
  details: Schema.optionalKey(textSchema),
  load: noteLoadSchema,
  expiresAt: Schema.optionalKey(Schema.Finite),
  sourceSessionId: Schema.optionalKey(idSchema),
  importedFrom: Schema.optionalKey(textSchema),
  createdAt: Schema.Finite,
  updatedAt: Schema.Finite,
  generatedBy: Schema.Literals(['agent', 'user']),
  confirmedByUserAt: Schema.optionalKey(Schema.Finite),
})

const untilEditSchema = Schema.Union([
  Schema.Struct({ kind: Schema.Literal('keep') }),
  Schema.Struct({ kind: Schema.Literal('clear') }),
  Schema.Struct({ kind: Schema.Literal('set'), value: Schema.String }),
])

export const memoryNotesCommandSchema = Schema.Union([
  Schema.Struct({
    operation: Schema.Literal('edit'),
    scope: memoryNotesScopeSchema,
    noteId: idSchema,
    text: textSchema,
    details: textSchema,
    until: untilEditSchema,
  }),
  Schema.Struct({
    operation: Schema.Literal('set-load'),
    scope: memoryNotesScopeSchema,
    noteId: idSchema,
    load: noteLoadSchema,
  }),
  Schema.Struct({
    operation: Schema.Literal('delete'),
    scope: memoryNotesScopeSchema,
    noteIds: Schema.Array(idSchema).pipe(
      Schema.check(SchemaCheck.minItems(1)),
      Schema.check(SchemaCheck.maxItems(MAX_NOTES_PER_COMMAND)),
    ),
  }),
  Schema.Struct({
    operation: Schema.Literal('restore'),
    scope: memoryNotesScopeSchema,
    notes: Schema.Array(noteRecordSchema).pipe(
      Schema.check(SchemaCheck.minItems(1)),
      Schema.check(SchemaCheck.maxItems(MAX_NOTES_PER_COMMAND)),
    ),
  }),
  Schema.Struct({ operation: Schema.Literal('delete-expired'), scope: memoryNotesScopeSchema }),
  Schema.Struct({
    operation: Schema.Literal('move-to-personal'),
    projectPath: pathSchema,
    noteId: idSchema,
  }),
])

const memoryProviderChoiceSchema = Schema.Literals(MEMORY_PROVIDER_CHOICES)

/** The provider whose notes Settings > Memory counts before a switch (#622 decision 5). */
export const memoryProviderNotesCountRequestSchema = memoryProviderChoiceSchema

/** The copy Settings > Memory asks for before it switches provider (#622 decisions 5 and 24). */
export const memoryNotesCopyRequestSchema = Schema.Struct({
  from: memoryProviderChoiceSchema,
  to: memoryProviderChoiceSchema,
})

/** What the folder dialog is for; absent is Comb's folder. */
export const memoryFolderPurposeSchema = Schema.Union([
  Schema.Struct({ kind: Schema.Literal('comb') }),
  Schema.Struct({ kind: Schema.Literal('vault') }),
  Schema.Struct({ kind: Schema.Literal('in-vault'), vault: pathSchema }),
])
