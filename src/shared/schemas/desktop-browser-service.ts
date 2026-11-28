import {
  BROWSER_PREVIEW_VIEWPORT_MAX_AREA,
  BROWSER_PREVIEW_VIEWPORT_MAX_DIMENSION,
  BROWSER_PREVIEW_VIEWPORT_MIN_DIMENSION,
} from '@shared/browser-preview-viewports'
import { decodeUnknownExactOrThrow, Schema, SchemaCheck } from '@shared/schema'
import { SessionId } from '@shared/types/brand'
import { BROWSER_PREVIEW_AUTOMATION_LIMITS as LIMITS } from '@shared/types/browser-preview-automation'
import { BROWSER_PREVIEW_VIEWPORT_PRESET_IDS } from '@shared/types/browser-preview-controls'
import type {
  DesktopBrowserCommand,
  DesktopBrowserInputMap,
  DesktopBrowserOperation,
  DesktopBrowserResult,
  DesktopBrowserValueMap,
} from '@shared/types/desktop-browser-service'
import {
  browserPreviewAppearanceSchema,
  browserPreviewViewportSchema,
} from './browser-preview-controls'
import {
  desktopBrowserJsonValueSchema,
  desktopBrowserSnapshotSchema,
  desktopBrowserStatusSchema,
} from './desktop-browser-values'
import { sessionInputIdSchema, sessionInputPathSchema } from './session-input'

const MAX_URL_LENGTH = 8_192
const MAX_TCP_PORT = 65_535
const MAX_TEXT_LENGTH = 64_000
const MAX_MODIFIERS = 4
const textSchema = Schema.String.pipe(Schema.check(SchemaCheck.maxLength(MAX_TEXT_LENGTH)))
const nonemptyTextSchema = textSchema.pipe(Schema.check(SchemaCheck.minLength(1)))
const urlSchema = Schema.String.pipe(
  Schema.check(SchemaCheck.minLength(1)),
  Schema.check(SchemaCheck.maxLength(MAX_URL_LENGTH)),
)
const finiteSchema = Schema.Number.pipe(Schema.check(SchemaCheck.finite()))
const positiveIntegerSchema = finiteSchema.pipe(
  Schema.check(SchemaCheck.int()),
  Schema.check(SchemaCheck.positive()),
  Schema.check(SchemaCheck.lessThanOrEqualTo(Number.MAX_SAFE_INTEGER)),
)
const timeoutSchema = Schema.optionalKey(
  positiveIntegerSchema.pipe(Schema.check(SchemaCheck.lessThanOrEqualTo(LIMITS.MAX_TIMEOUT_MS))),
)
const targetFields = { tabId: Schema.optionalKey(sessionInputIdSchema) }
const selectorFields = {
  selector: Schema.optionalKey(nonemptyTextSchema),
  locator: Schema.optionalKey(nonemptyTextSchema),
}
const targetSchema = Schema.Struct(targetFields)
const scopeSchema = Schema.Struct({
  sessionId: sessionInputIdSchema.pipe(Schema.fromBrand('SessionId', SessionId)),
  workingPath: sessionInputPathSchema.pipe(
    Schema.check(SchemaCheck.minLength(1)),
    Schema.check(Schema.makeFilter((value) => !value.includes('\0'))),
  ),
})
const dimensionSchema = positiveIntegerSchema.pipe(
  Schema.check(SchemaCheck.greaterThanOrEqualTo(BROWSER_PREVIEW_VIEWPORT_MIN_DIMENSION)),
  Schema.check(SchemaCheck.lessThanOrEqualTo(BROWSER_PREVIEW_VIEWPORT_MAX_DIMENSION)),
)
const navigationTargetSchema = Schema.Union([
  Schema.Struct({ kind: Schema.Literal('url'), url: urlSchema }),
  Schema.Struct({
    kind: Schema.Literal('environment-port'),
    port: positiveIntegerSchema.pipe(Schema.check(SchemaCheck.lessThanOrEqualTo(MAX_TCP_PORT))),
    protocol: Schema.optionalKey(Schema.Literals(['http', 'https'])),
    path: Schema.optionalKey(
      Schema.String.pipe(Schema.check(SchemaCheck.maxLength(MAX_URL_LENGTH))),
    ),
  }),
])
const resizeSchema = Schema.Union([
  Schema.Struct({ ...targetFields, mode: Schema.Literal('fill') }),
  Schema.Struct({
    ...targetFields,
    mode: Schema.Literal('freeform'),
    width: dimensionSchema,
    height: dimensionSchema,
  }).pipe(
    Schema.check(
      Schema.makeFilter(({ width, height }) => width * height <= BROWSER_PREVIEW_VIEWPORT_MAX_AREA),
    ),
  ),
  Schema.Struct({
    ...targetFields,
    mode: Schema.Literal('preset'),
    preset: Schema.Literals(BROWSER_PREVIEW_VIEWPORT_PRESET_IDS),
    orientation: Schema.optionalKey(Schema.Literals(['portrait', 'landscape'])),
  }),
])
function command<Operation extends DesktopBrowserOperation, Encoded>(
  operation: Operation,
  input: Schema.Codec<DesktopBrowserInputMap[Operation], Encoded>,
) {
  return Schema.Struct({
    service: Schema.Literal('browser'),
    operation: Schema.Literal(operation),
    scope: scopeSchema,
    input,
  })
}

/** Decode exactly at the reverse-RPC boundary; native services retain semantic validation. */
const desktopBrowserCommandWireSchema = Schema.Union([
  command('status', targetSchema),
  command(
    'open',
    Schema.Struct({
      ...targetFields,
      url: Schema.optionalKey(urlSchema),
      open: Schema.optionalKey(Schema.Boolean),
      reuseExistingTab: Schema.optionalKey(Schema.Boolean),
    }),
  ),
  command(
    'navigate',
    Schema.Struct({
      ...targetFields,
      url: Schema.optionalKey(urlSchema),
      target: Schema.optionalKey(navigationTargetSchema),
      readiness: Schema.optionalKey(Schema.Literals(['load', 'domContentLoaded', 'none'])),
      timeoutMs: timeoutSchema,
    }),
  ),
  command('resize', resizeSchema),
  command(
    'setAppearance',
    Schema.Struct({ ...targetFields, colorScheme: browserPreviewAppearanceSchema }),
  ),
  command('snapshot', targetSchema),
  command(
    'click',
    Schema.Struct({
      ...targetFields,
      ...selectorFields,
      x: Schema.optionalKey(finiteSchema),
      y: Schema.optionalKey(finiteSchema),
      timeoutMs: timeoutSchema,
    }),
  ),
  command(
    'type',
    Schema.Struct({
      ...targetFields,
      ...selectorFields,
      text: textSchema,
      clear: Schema.optionalKey(Schema.Boolean),
      timeoutMs: timeoutSchema,
    }),
  ),
  command(
    'press',
    Schema.Struct({
      ...targetFields,
      key: nonemptyTextSchema,
      modifiers: Schema.optionalKey(
        Schema.Array(Schema.Literals(['Alt', 'Control', 'Meta', 'Shift'])).pipe(
          Schema.check(SchemaCheck.maxItems(MAX_MODIFIERS)),
        ),
      ),
    }),
  ),
  command(
    'scroll',
    Schema.Struct({
      ...targetFields,
      ...selectorFields,
      deltaX: Schema.optionalKey(finiteSchema),
      deltaY: Schema.optionalKey(finiteSchema),
    }),
  ),
  command(
    'evaluate',
    Schema.Struct({
      ...targetFields,
      expression: Schema.String.pipe(
        Schema.check(SchemaCheck.minLength(1)),
        Schema.check(SchemaCheck.maxLength(LIMITS.EXPRESSION_LENGTH)),
      ),
      awaitPromise: Schema.optionalKey(Schema.Boolean),
      returnByValue: Schema.optionalKey(Schema.Boolean),
    }),
  ),
  command(
    'waitFor',
    Schema.Struct({
      ...targetFields,
      ...selectorFields,
      text: Schema.optionalKey(textSchema),
      urlIncludes: Schema.optionalKey(textSchema),
      timeoutMs: timeoutSchema,
    }),
  ),
  command('startRecording', targetSchema),
  command('stopRecording', targetSchema),
])

function result<
  Operation extends DesktopBrowserOperation,
  Value extends DesktopBrowserValueMap[Operation],
  Encoded,
>(operation: Operation, value: Schema.Codec<Value, Encoded>) {
  return Schema.Struct({
    service: Schema.Literal('browser'),
    operation: Schema.Literal(operation),
    value,
  })
}

const desktopBrowserResultWireSchema = Schema.Union([
  result('status', desktopBrowserStatusSchema),
  result('open', desktopBrowserStatusSchema),
  result('navigate', desktopBrowserStatusSchema),
  result(
    'resize',
    Schema.Struct({ tabId: sessionInputIdSchema, viewport: browserPreviewViewportSchema }),
  ),
  result(
    'setAppearance',
    Schema.Struct({ tabId: sessionInputIdSchema, colorScheme: browserPreviewAppearanceSchema }),
  ),
  result('snapshot', desktopBrowserSnapshotSchema),
  result('click', Schema.Null),
  result('type', Schema.Null),
  result('press', Schema.Null),
  result('scroll', Schema.Null),
  result('evaluate', desktopBrowserJsonValueSchema),
  result('waitFor', Schema.Null),
  result(
    'startRecording',
    Schema.Struct({
      tabId: sessionInputIdSchema,
      recording: Schema.Boolean,
      startedAt: Schema.NullOr(textSchema),
    }),
  ),
  result(
    'stopRecording',
    Schema.Struct({
      id: sessionInputIdSchema,
      tabId: sessionInputIdSchema,
      path: sessionInputPathSchema,
      mimeType: nonemptyTextSchema,
      sizeBytes: finiteSchema.pipe(
        Schema.check(SchemaCheck.int()),
        Schema.check(SchemaCheck.nonNegative()),
        Schema.check(SchemaCheck.lessThanOrEqualTo(Number.MAX_SAFE_INTEGER)),
      ),
      createdAt: textSchema,
    }),
  ),
])

export const desktopBrowserCommandSchema: Schema.Codec<DesktopBrowserCommand> = Schema.toType(
  desktopBrowserCommandWireSchema,
)
export const desktopBrowserResultSchema: Schema.Codec<DesktopBrowserResult> = Schema.toType(
  desktopBrowserResultWireSchema,
)

export function decodeDesktopBrowserCommand(value: unknown) {
  return decodeUnknownExactOrThrow(desktopBrowserCommandSchema, value)
}

export function decodeDesktopBrowserResult(value: unknown) {
  return decodeUnknownExactOrThrow(desktopBrowserResultSchema, value)
}
