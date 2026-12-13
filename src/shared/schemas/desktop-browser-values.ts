import { Schema, SchemaCheck } from '@shared/schema'
import { BROWSER_PREVIEW_AUTOMATION_LIMITS as LIMITS } from '@shared/types/browser-preview-automation'
import { BROWSER_PREVIEW_CAPTURE_LIMITS } from '@shared/types/browser-preview-controls'
import {
  browserPreviewAppearanceSchema,
  browserPreviewViewportSchema,
} from './browser-preview-controls'
import { sessionInputIdSchema } from './session-input'
import { checkableJsonValueSchema } from './validation'

const MAX_TEXT_LENGTH = 64_000
const MAX_JSON_RESULT_BYTES = LIMITS.RESULT_BYTES
const MAX_ACCESSIBILITY_TREE_BYTES = 8 * 1024 * 1024
const BASE64_INPUT_BYTES = 3
const BASE64_OUTPUT_CHARACTERS = 4
const MAX_BASE64_LENGTH =
  Math.ceil(BROWSER_PREVIEW_CAPTURE_LIMITS.SCREENSHOT_BYTES / BASE64_INPUT_BYTES) *
  BASE64_OUTPUT_CHARACTERS
const textSchema = Schema.String.pipe(Schema.check(SchemaCheck.maxLength(MAX_TEXT_LENGTH)))
const finiteSchema = Schema.Number.pipe(Schema.check(SchemaCheck.finite()))
const positiveIntegerSchema = finiteSchema.pipe(
  Schema.check(SchemaCheck.int()),
  Schema.check(SchemaCheck.positive()),
  Schema.check(SchemaCheck.lessThanOrEqualTo(Number.MAX_SAFE_INTEGER)),
)

export const desktopBrowserStatusSchema = Schema.Struct({
  available: Schema.Boolean,
  visible: Schema.Boolean,
  tabId: Schema.NullOr(sessionInputIdSchema),
  url: Schema.NullOr(textSchema),
  title: Schema.NullOr(textSchema),
  loading: Schema.Boolean,
  viewport: Schema.NullOr(browserPreviewViewportSchema),
  appearance: Schema.NullOr(browserPreviewAppearanceSchema),
})
function boundedJsonSchema(maxBytes: number) {
  return checkableJsonValueSchema.pipe(
    Schema.check(
      Schema.makeFilter((value) => {
        let finite = true
        const encoded = JSON.stringify(value, (_key, entry: unknown) => {
          if (typeof entry === 'number' && !Number.isFinite(entry)) finite = false
          return entry
        })
        return finite && new TextEncoder().encode(encoded).byteLength <= maxBytes
      }),
    ),
  )
}
export const desktopBrowserJsonValueSchema = boundedJsonSchema(MAX_JSON_RESULT_BYTES)
const elementSchema = Schema.Struct({
  tag: textSchema,
  role: Schema.NullOr(textSchema),
  name: textSchema,
  selector: textSchema,
  x: finiteSchema,
  y: finiteSchema,
  width: finiteSchema,
  height: finiteSchema,
})
const consoleSchema = Schema.Struct({
  level: textSchema,
  text: textSchema,
  timestamp: textSchema,
  source: Schema.optionalKey(textSchema),
})
const networkSchema = Schema.Struct({
  url: textSchema,
  method: textSchema,
  status: Schema.NullOr(finiteSchema),
  failed: Schema.Boolean,
  errorText: Schema.optionalKey(textSchema),
  timestamp: textSchema,
})
const actionSchema = Schema.Struct({
  id: textSchema,
  action: textSchema,
  status: Schema.Literals(['running', 'succeeded', 'failed', 'interrupted']),
  startedAt: textSchema,
  completedAt: Schema.optionalKey(textSchema),
  error: Schema.optionalKey(textSchema),
})
const screenshotSchema = Schema.Struct({
  mimeType: Schema.Literal('image/png'),
  data: Schema.String.pipe(
    Schema.check(SchemaCheck.minLength(BASE64_OUTPUT_CHARACTERS)),
    Schema.check(SchemaCheck.maxLength(MAX_BASE64_LENGTH)),
    Schema.check(SchemaCheck.pattern(/^[A-Za-z0-9+/]*={0,2}$/)),
    Schema.check(Schema.makeFilter((value) => value.length % BASE64_OUTPUT_CHARACTERS === 0)),
  ),
  width: positiveIntegerSchema,
  height: positiveIntegerSchema,
}).pipe(
  Schema.check(
    Schema.makeFilter(
      ({ width, height }) => width * height <= BROWSER_PREVIEW_CAPTURE_LIMITS.SCREENSHOT_PIXELS,
    ),
  ),
)
export const desktopBrowserSnapshotSchema = Schema.Struct({
  url: textSchema,
  title: textSchema,
  loading: Schema.Boolean,
  visibleText: Schema.String.pipe(Schema.check(SchemaCheck.maxLength(LIMITS.VISIBLE_TEXT_LENGTH))),
  interactiveElements: Schema.Array(elementSchema).pipe(
    Schema.check(SchemaCheck.maxItems(LIMITS.INTERACTIVE_ELEMENTS)),
  ),
  accessibilityTree: boundedJsonSchema(MAX_ACCESSIBILITY_TREE_BYTES),
  consoleEntries: Schema.Array(consoleSchema).pipe(
    Schema.check(SchemaCheck.maxItems(LIMITS.CONSOLE_ENTRIES)),
  ),
  networkEntries: Schema.Array(networkSchema).pipe(
    Schema.check(SchemaCheck.maxItems(LIMITS.NETWORK_ENTRIES)),
  ),
  actionTimeline: Schema.Array(actionSchema).pipe(
    Schema.check(SchemaCheck.maxItems(LIMITS.ACTION_EVENTS)),
  ),
  screenshot: Schema.NullOr(screenshotSchema),
  screenshotUnavailable: Schema.optionalKey(textSchema),
})
