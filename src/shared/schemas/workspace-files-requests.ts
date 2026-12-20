/**
 * The request objects the window passes to the `workspace-files:*` IPC channels. Each schema is
 * the one source of its payload: `@shared/types/workspace-files` and
 * `@shared/types/workspace-external-editor` export the inferred types, and the main handler
 * decodes with these schemas.
 */
import { WORKSPACE_FILES } from '@shared/constants/resource-limits'
import { WORKSPACE_EDITOR_PERFORMANCE } from '@shared/constants/workspace-editor-performance'
import { Schema, SchemaCheck } from '@shared/schema'
import { WORKSPACE_EXTERNAL_EDITOR_DEFINITIONS } from '@shared/types/workspace-external-editor'
import { WORKSPACE_TEXT_ENCODINGS } from '@shared/types/workspace-files'

export const workspaceNonEmptyStringSchema = Schema.String.pipe(
  Schema.check(SchemaCheck.minLength(1)),
)
const nonNegativeIntegerSchema = Schema.Number.pipe(
  Schema.check(SchemaCheck.int()),
  Schema.check(SchemaCheck.greaterThanOrEqualTo(0)),
)
/** A 1-based line or column in a file. */
export const filePositionSchema = Schema.Number.pipe(
  Schema.check(SchemaCheck.int()),
  Schema.check(SchemaCheck.greaterThan(0)),
)
const focusedEditTextSchema = Schema.String.pipe(
  Schema.check(SchemaCheck.maxLength(WORKSPACE_EDITOR_PERFORMANCE.FOCUSED_EDIT_MAX_BYTES)),
)

export const workspaceFileWriteInputSchema = Schema.Struct({
  projectPath: workspaceNonEmptyStringSchema,
  path: workspaceNonEmptyStringSchema,
  content: focusedEditTextSchema,
  expectedRevision: workspaceNonEmptyStringSchema,
})

export const workspaceDocumentChangeSchema = Schema.Struct({
  rangeOffset: nonNegativeIntegerSchema,
  rangeLength: nonNegativeIntegerSchema,
  text: focusedEditTextSchema,
})

export const workspaceDocumentEditBatchSchema = Schema.Struct({
  version: nonNegativeIntegerSchema,
  changes: Schema.Array(workspaceDocumentChangeSchema).pipe(
    Schema.check(SchemaCheck.maxItems(WORKSPACE_FILES.DOCUMENT_EDIT_CHANGES_PER_BATCH_LIMIT)),
  ),
})

export const workspaceDocumentApplyInputSchema = Schema.Struct({
  projectPath: workspaceNonEmptyStringSchema,
  path: workspaceNonEmptyStringSchema,
  expectedRevision: workspaceNonEmptyStringSchema,
  baseVersion: nonNegativeIntegerSchema,
  batches: Schema.Array(workspaceDocumentEditBatchSchema).pipe(
    Schema.check(SchemaCheck.maxItems(WORKSPACE_FILES.DOCUMENT_EDIT_BATCH_LIMIT)),
  ),
  normalizeLineEnding: Schema.optionalKey(Schema.Literals(['lf', 'crlf'])),
  targetEncoding: Schema.optionalKey(Schema.Literals(WORKSPACE_TEXT_ENCODINGS)),
})

export const workspaceEntryCreateInputSchema = Schema.Struct({
  projectPath: workspaceNonEmptyStringSchema,
  path: workspaceNonEmptyStringSchema,
  kind: Schema.Literals(['file', 'directory']),
})

export const workspaceEntryMutationInputSchema = Schema.Struct({
  projectPath: workspaceNonEmptyStringSchema,
  path: workspaceNonEmptyStringSchema,
  targetPath: Schema.optionalKey(workspaceNonEmptyStringSchema),
  overwrite: Schema.optionalKey(Schema.Boolean),
})

const externalEditorIdSchema = Schema.Literals(
  WORKSPACE_EXTERNAL_EDITOR_DEFINITIONS.map((editor) => editor.id),
)

export const workspaceAbsoluteFileExternalOpenInputSchema = Schema.Struct({
  path: workspaceNonEmptyStringSchema,
  editor: externalEditorIdSchema,
  line: Schema.optionalKey(filePositionSchema),
  column: Schema.optionalKey(filePositionSchema),
})

export const workspaceFileExternalOpenInputSchema = Schema.Struct({
  projectPath: workspaceNonEmptyStringSchema,
  ...workspaceAbsoluteFileExternalOpenInputSchema.fields,
})
