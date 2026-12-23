/**
 * What the Session Host accepts from the Memory page (#622 decision 20): the set of notes to
 * show, and each change the page asks for. The Host checks the note itself (its text, details and
 * `until`) with Memory's own rules; these only bound the shapes.
 */
import { NOTE_LOAD_KINDS, NOTE_OPEN_URL_MAX_LENGTH } from '@shared/constants/memory'
import { Schema, SchemaCheck } from '@shared/schema'
import { hasUnsafeNoteUrlCharacter } from '@shared/utils/note-open-url'
import { extensionInstallScopeSchema } from './extension-install'

const MAX_PATH_LENGTH = 4096
/** An extension provider's qualified note ID can carry a vault path (ADR 0097). */
const MAX_ID_LENGTH = 1024
const MAX_PROVIDER_KEY_LENGTH = 256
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
  providerKey: Schema.optionalKey(idSchema),
  readOnly: Schema.optionalKey(Schema.Literal(true)),
  folder: Schema.optionalKey(textSchema),
  openUrl: Schema.optionalKey(
    Schema.String.pipe(Schema.check(SchemaCheck.maxLength(NOTE_OPEN_URL_MAX_LENGTH))),
  ),
  shortened: Schema.optionalKey(Schema.Literal(true)),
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

/** A Memory provider's key: `comb` or `ext:<extensionId>/<providerId>` (ADR 0097). */
export const memoryProviderKeySchema = Schema.String.pipe(
  Schema.check(SchemaCheck.minLength(1)),
  Schema.check(SchemaCheck.maxLength(MAX_PROVIDER_KEY_LENGTH)),
)

/** The copy of Personal notes from one Memory provider into another (#622 decision 5, ADR 0097). */
export const memoryNotesCopyRequestSchema = Schema.Struct({
  from: memoryProviderKeySchema,
  to: memoryProviderKeySchema,
})

/** A change to which Memory providers are on, or where new notes go (ADR 0097). */
export const memoryProvidersUpdateSchema = Schema.Union([
  Schema.Struct({
    operation: Schema.Literal('set-enabled'),
    providerKey: memoryProviderKeySchema,
    enabled: Schema.Boolean,
  }),
  Schema.Struct({
    operation: Schema.Literal('set-destination'),
    providerKey: memoryProviderKeySchema,
  }),
])

const MAX_IMPORT_NAME_LENGTH = 255
const MAX_IMPORT_ORIGIN_LENGTH = 512
const MAX_IMPORT_FILE_TEXT_LENGTH = 1024 * 1024
const MAX_NOTES_PER_IMPORT = 2000

const nonEmptyImportText = (max: number) =>
  Schema.String.pipe(
    Schema.check(SchemaCheck.minLength(1)),
    Schema.check(SchemaCheck.maxLength(max)),
  )

export const memoryImportPreviewRequestSchema = Schema.Union([
  Schema.Struct({ kind: Schema.Literal('found'), path: pathSchema }),
  Schema.Struct({
    kind: Schema.Literal('chosen'),
    name: nonEmptyImportText(MAX_IMPORT_NAME_LENGTH),
    text: Schema.String.pipe(Schema.check(SchemaCheck.maxLength(MAX_IMPORT_FILE_TEXT_LENGTH))),
  }),
])

export const memoryNotesImportRequestSchema = Schema.Struct({
  origin: nonEmptyImportText(MAX_IMPORT_ORIGIN_LENGTH),
  notes: Schema.Array(
    Schema.Struct({ text: textSchema, details: Schema.optionalKey(textSchema) }),
  ).pipe(
    Schema.check(SchemaCheck.minItems(1)),
    Schema.check(SchemaCheck.maxItems(MAX_NOTES_PER_IMPORT)),
  ),
})

/** The page asks to open a note's link; the Host reads the note and checks its link (Q53). */
export const memoryNoteLinkRequestSchema = Schema.Struct({
  scope: memoryNotesScopeSchema,
  noteId: idSchema,
  approvalToken: Schema.optionalKey(idSchema),
})

const linkMessageSchema = Schema.String.pipe(Schema.check(SchemaCheck.maxLength(MAX_TEXT_LENGTH)))

/** Settings > Extensions takes back one Allow; only the Host writes the setting (Q53). */
export const memoryNoteLinkRevokeRequestSchema = Schema.Struct({
  extensionId: idSchema,
  scope: extensionInstallScopeSchema,
  scheme: linkMessageSchema,
})

/** What the Session Host decided about a note's link; the window decodes it before it opens. */
export const memoryNoteLinkDecisionSchema = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal('open'),
    url: Schema.String.pipe(
      Schema.check(SchemaCheck.minLength(1)),
      Schema.check(SchemaCheck.maxLength(NOTE_OPEN_URL_MAX_LENGTH)),
      Schema.check(
        Schema.makeFilter(
          (url) =>
            !hasUnsafeNoteUrlCharacter(url) || 'Must hold no control character, space or DEL.',
        ),
      ),
    ),
    allowed: Schema.optionalKey(Schema.Literal(true)),
  }),
  Schema.Struct({
    kind: Schema.Literal('needs-approval'),
    extensionId: idSchema,
    extensionName: linkMessageSchema,
    scheme: linkMessageSchema,
    approvalToken: idSchema,
  }),
  Schema.Struct({ kind: Schema.Literal('refused'), message: linkMessageSchema }),
])
