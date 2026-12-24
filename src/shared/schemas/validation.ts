/**
 * Centralized Effect schemas for runtime boundary validation.
 *
 * Schemas here replace cast-heavy JSON.parse / IPC / external API boundaries.
 * Consumers should decode through `safeDecodeUnknown` / `decodeUnknownOrThrow`
 * from `src/shared/schema.ts`.
 */

import {
  MAX_INLINE_VISUALIZATION_PATH_LENGTH,
  MAX_INLINE_VISUALIZATION_STATE_BYTES,
} from '@shared/constants/inline-visualization'
import {
  checkableJsonValueSchema,
  jsonValueSchema,
} from '@openwaggle/extension-sdk/internal/json-schemas'
import { ATTACHMENT } from '@shared/constants/resource-limits'
import { Schema, type SchemaType, SchemaCheck } from '@shared/schema'
import type { AgentSendPayload } from '@shared/types/agent'
import { AGENT_AUTHORIZATION_MODES } from '@shared/types/agent-authorization'
import { AGENT_AUTHORIZATION_CAPABILITIES } from '@shared/types/agent-authorization-grants'
import {
  BROWSER_PREVIEW_ANNOTATION_STYLE_PROPERTIES,
  BROWSER_PREVIEW_CAPTURE_LIMITS,
} from '@shared/types/browser-preview-controls'
import { storedProjectActionsSchema } from './project-actions'
import { providerRestrictionScopeSchema } from './provider-restriction-scope'
import {
  sessionInputIdSchema,
  sessionInputItemTextSchema,
  sessionInputPathSchema,
  sessionInputTextSchema,
} from './session-input'
import { toWaggleInvocation, waggleInvocationSchema } from './waggle'

/**
 * How the model gets an attachment: its text, the image, or the PDF. A `file` is any file kept
 * as a copy on disk (videos, spreadsheets, archives, binary files): the agent gets its copied path
 * in the Chat folder or the Session's attachment folder under `userData` (ADR 0076 amendment).
 */
export const attachmentKindSchema = Schema.Literals(['text', 'image', 'pdf', 'file'])
export const attachmentOriginSchema = Schema.Literals([
  'user-file',
  'auto-paste-text',
  'browser-preview',
  'session-resource',
])
const BROWSER_PREVIEW_PAGE_URL_MAX_LENGTH = 8_192
const BROWSER_PREVIEW_PAGE_TITLE_MAX_LENGTH = 512
const BROWSER_PREVIEW_TAG_NAME_MAX_LENGTH = 64
const BROWSER_PREVIEW_ROLE_MAX_LENGTH = 128
const BROWSER_PREVIEW_SOURCE_POSITION_MAX = 10_000_000
const browserPreviewSourcePositionSchema = Schema.NullOr(
  Schema.Number.pipe(
    Schema.check(SchemaCheck.int()),
    Schema.check(SchemaCheck.greaterThan(0)),
    Schema.check(SchemaCheck.lessThanOrEqualTo(BROWSER_PREVIEW_SOURCE_POSITION_MAX)),
  ),
)

export const browserPreviewAttachmentSchema = Schema.Struct({
  pageUrl: Schema.String.pipe(
    Schema.check(SchemaCheck.maxLength(BROWSER_PREVIEW_PAGE_URL_MAX_LENGTH)),
  ),
  pageTitle: Schema.String.pipe(
    Schema.check(SchemaCheck.maxLength(BROWSER_PREVIEW_PAGE_TITLE_MAX_LENGTH)),
  ),
  selector: Schema.String.pipe(
    Schema.check(SchemaCheck.minLength(1)),
    Schema.check(SchemaCheck.maxLength(BROWSER_PREVIEW_CAPTURE_LIMITS.PICK_SELECTOR_LENGTH)),
  ),
  tagName: Schema.String.pipe(
    Schema.check(SchemaCheck.minLength(1)),
    Schema.check(SchemaCheck.maxLength(BROWSER_PREVIEW_TAG_NAME_MAX_LENGTH)),
  ),
  role: Schema.NullOr(
    Schema.String.pipe(Schema.check(SchemaCheck.maxLength(BROWSER_PREVIEW_ROLE_MAX_LENGTH))),
  ),
  elementText: Schema.String.pipe(
    Schema.check(SchemaCheck.maxLength(BROWSER_PREVIEW_CAPTURE_LIMITS.PICK_TEXT_LENGTH)),
  ),
  comment: Schema.String.pipe(
    Schema.check(SchemaCheck.maxLength(BROWSER_PREVIEW_CAPTURE_LIMITS.PICK_TEXT_LENGTH)),
  ),
  elementCount: Schema.optionalKey(
    Schema.Number.pipe(
      Schema.check(SchemaCheck.int()),
      Schema.check(SchemaCheck.greaterThanOrEqualTo(0)),
      Schema.check(SchemaCheck.lessThanOrEqualTo(BROWSER_PREVIEW_CAPTURE_LIMITS.PICK_ELEMENTS)),
    ),
  ),
  regionCount: Schema.optionalKey(
    Schema.Number.pipe(
      Schema.check(SchemaCheck.int()),
      Schema.check(SchemaCheck.greaterThanOrEqualTo(0)),
      Schema.check(SchemaCheck.lessThanOrEqualTo(BROWSER_PREVIEW_CAPTURE_LIMITS.PICK_REGIONS)),
    ),
  ),
  drawingCount: Schema.optionalKey(
    Schema.Number.pipe(
      Schema.check(SchemaCheck.int()),
      Schema.check(SchemaCheck.greaterThanOrEqualTo(0)),
      Schema.check(SchemaCheck.lessThanOrEqualTo(BROWSER_PREVIEW_CAPTURE_LIMITS.PICK_STROKES)),
    ),
  ),
  styleChangeCount: Schema.optionalKey(
    Schema.Number.pipe(
      Schema.check(SchemaCheck.int()),
      Schema.check(SchemaCheck.greaterThanOrEqualTo(0)),
      Schema.check(
        SchemaCheck.lessThanOrEqualTo(
          BROWSER_PREVIEW_CAPTURE_LIMITS.PICK_ELEMENTS *
            BROWSER_PREVIEW_ANNOTATION_STYLE_PROPERTIES.length,
        ),
      ),
    ),
  ),
  componentName: Schema.optionalKey(
    Schema.NullOr(
      Schema.String.pipe(
        Schema.check(SchemaCheck.maxLength(BROWSER_PREVIEW_CAPTURE_LIMITS.PICK_COMPONENT_LENGTH)),
      ),
    ),
  ),
  sourceFile: Schema.optionalKey(
    Schema.NullOr(
      Schema.String.pipe(
        Schema.check(SchemaCheck.maxLength(BROWSER_PREVIEW_CAPTURE_LIMITS.PICK_SOURCE_LENGTH)),
      ),
    ),
  ),
  sourceLine: Schema.optionalKey(browserPreviewSourcePositionSchema),
})

/** The one JSON schema: the SDK's, since a recursive type cannot be inferred from its schema. */
export { checkableJsonValueSchema, jsonValueSchema }

export const jsonObjectSchema = Schema.Record(Schema.String, Schema.mutableKey(jsonValueSchema))

const jsonLooseRecordSchema = Schema.Record(Schema.String, Schema.Unknown)

export const preparedAttachmentSchema = Schema.Struct({
  id: sessionInputIdSchema,
  kind: attachmentKindSchema,
  origin: Schema.optionalKey(attachmentOriginSchema),
  name: sessionInputItemTextSchema,
  path: sessionInputPathSchema,
  mimeType: sessionInputItemTextSchema,
  // The widest bound any attachment kind may claim; each kind's own limit is enforced where the
  // file is read (ADR 0068 / ADR 0076: copy-only files stream to disk up to MAX_FILE_SIZE_BYTES).
  sizeBytes: Schema.Number.pipe(
    Schema.check(SchemaCheck.int()),
    Schema.check(SchemaCheck.between(0, ATTACHMENT.MAX_FILE_SIZE_BYTES)),
  ),
  contentSha256: Schema.optionalKey(
    Schema.String.pipe(Schema.check(SchemaCheck.pattern(/^[a-f0-9]{64}$/))),
  ),
  extractedText: Schema.String.pipe(
    Schema.check(SchemaCheck.maxLength(ATTACHMENT.MAX_EXTRACTED_TEXT_CHARS)),
  ),
  browserPreview: Schema.optionalKey(browserPreviewAttachmentSchema),
})

const MAX_INLINE_VISUALIZATION_TITLE_LENGTH = 250
/** Bounded JSON a visualization reports; the same bound applies when the host restores it. */
export const inlineVisualizationStateSchema = checkableJsonValueSchema.pipe(
  Schema.check(
    Schema.makeFilter((value) => {
      try {
        return (
          new TextEncoder().encode(JSON.stringify(value)).byteLength <=
          MAX_INLINE_VISUALIZATION_STATE_BYTES
        )
      } catch {
        return false
      }
    }),
  ),
)

export const inlineVisualizationContextSchema = Schema.Struct({
  title: Schema.String.pipe(
    Schema.check(SchemaCheck.maxLength(MAX_INLINE_VISUALIZATION_TITLE_LENGTH)),
  ),
  sourcePath: Schema.String.pipe(
    Schema.check(SchemaCheck.maxLength(MAX_INLINE_VISUALIZATION_PATH_LENGTH)),
  ),
  state: inlineVisualizationStateSchema,
})

export const agentSendPayloadSchema = Schema.Struct({
  text: sessionInputTextSchema,
  attachments: Schema.mutable(
    Schema.Array(preparedAttachmentSchema).pipe(
      Schema.check(SchemaCheck.maxItems(ATTACHMENT.MAX_COUNT)),
    ),
  ),
  waggle: Schema.optionalKey(waggleInvocationSchema),
  visualizationContext: Schema.optionalKey(inlineVisualizationContextSchema),
})

export function toAgentSendPayload(input: SchemaType<typeof agentSendPayloadSchema>) {
  const payload: AgentSendPayload = {
    text: input.text,
    attachments: input.attachments,
    ...(input.waggle ? { waggle: toWaggleInvocation(input.waggle) } : {}),
    ...(input.visualizationContext ? { visualizationContext: input.visualizationContext } : {}),
  }
  return payload
}

export const projectPreferencesSchema = Schema.Struct({
  model: Schema.optionalKey(Schema.String),
  authorizationMode: Schema.optionalKey(Schema.Literals(AGENT_AUTHORIZATION_MODES)),
})

/**
 * A preference write where `null` clears the key. Distinct from the read schema, which has no nulls.
 * The two defaults are a Project default model (ADR 0074): the personal one is kept in the app's
 * settings store, the shared one in the project file's top-level `defaultModel`.
 */
export const projectPreferencesUpdateSchema = Schema.Struct({
  personalDefaultModel: Schema.optionalKey(Schema.NullOr(Schema.String)),
  sharedDefaultModel: Schema.optionalKey(Schema.NullOr(Schema.String)),
  authorizationMode: Schema.optionalKey(Schema.NullOr(Schema.Literals(AGENT_AUTHORIZATION_MODES))),
})

const positiveSafeIntegerSchema = Schema.Number.pipe(
  Schema.check(
    Schema.makeFilter((value) =>
      Number.isSafeInteger(value) && value > 0 ? true : 'Must be a positive safe integer.',
    ),
  ),
)

export const projectSessionHostPolicySchema = Schema.Struct({
  multiAgentEnabled: Schema.optionalKey(Schema.Boolean),
  parentConcurrencyLimit: Schema.optionalKey(positiveSafeIntegerSchema),
})

export const authorizationScopeKeySchema = Schema.Struct({
  requester: Schema.String,
  requesterId: Schema.String,
  capability: Schema.Literals(AGENT_AUTHORIZATION_CAPABILITIES),
  resource: Schema.optionalKey(Schema.String),
})

/** A saved approval as this build writes it; the published settings schema shows this one. */
export const scopedAuthorizationGrantSchema = Schema.Struct({
  requester: Schema.String,
  requesterId: Schema.String,
  capability: Schema.Literals(AGENT_AUTHORIZATION_CAPABILITIES),
  resource: Schema.optionalKey(Schema.String),
  grantedAt: Schema.Number,
})

/**
 * A saved approval as a file may hold it. A newer build may save a capability this one does not
 * know, or add a field: the reader skips that grant (it grants nothing here) instead of failing the
 * whole file, and a write keeps it as it was, unknown fields included.
 */
export const storedAuthorizationGrantSchema = Schema.StructWithRest(
  Schema.Struct({
    requester: Schema.String,
    requesterId: Schema.String,
    capability: Schema.String,
    resource: Schema.optionalKey(Schema.String),
    grantedAt: Schema.Number,
  }),
  [jsonLooseRecordSchema],
)

export const projectSettingsFileSchema = Schema.StructWithRest(
  Schema.Struct({
    preferences: Schema.optionalKey(projectPreferencesSchema),
    sessionHost: Schema.optionalKey(projectSessionHostPolicySchema),
    /**
     * The project's own provider restriction scope (CONTEXT.md, "Provider restriction"), which
     * outranks every app-side scope for this project. A provider id maps to its enabled/disabled
     * choice; the reserved `only` key names exactly the permitted providers.
     */
    providers: Schema.optionalKey(providerRestrictionScopeSchema),
    /**
     * The project's shared default model, a `provider/model` reference (ADR 0074). Kept loose here
     * and read by its own parser, so a bad value is ignored instead of invalidating the file.
     */
    defaultModel: Schema.optionalKey(jsonValueSchema),
    authorizationGrants: Schema.optionalKey(
      Schema.mutable(Schema.Array(storedAuthorizationGrantSchema)),
    ),
    pi: Schema.optionalKey(jsonObjectSchema),
    actions: Schema.optionalKey(storedProjectActionsSchema),
    /**
     * Shared Source control host declarations and Change request open destination (ADR 0048).
     * Kept loose here and read entry by entry, so one bad entry never invalidates the file.
     */
    sourceControl: Schema.optionalKey(jsonObjectSchema),
  }),
  [jsonLooseRecordSchema],
)
