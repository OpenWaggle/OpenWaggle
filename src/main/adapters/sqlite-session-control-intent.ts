import { MAX_NODE_TIMER_DELAY_MS } from '@shared/constants/time'
import { decodeUnknownExactOrThrow, parseJsonUnknown, Schema, SchemaCheck } from '@shared/schema'
import { inlineVisualizationContextSchema } from '@shared/schemas/validation'
import { visualizationCheckFollowUpMarkerSchema } from '@shared/schemas/visualization-check'
import { toWaggleInvocation, waggleInvocationSchema } from '@shared/schemas/waggle'
import { AGENT_AUTHORIZATION_MODES } from '@shared/types/agent-authorization'
import { SupportedModelId } from '@shared/types/brand'
import { THINKING_LEVELS } from '@shared/types/settings'

const followUpIntentFields = {
  text: Schema.String,
  attachmentIds: Schema.Array(Schema.String),
  waggle: Schema.optionalKey(waggleInvocationSchema),
  visualizationContext: Schema.optionalKey(inlineVisualizationContextSchema),
  interactionTimeoutMs: Schema.optionalKey(
    Schema.Number.pipe(
      Schema.check(SchemaCheck.int()),
      Schema.check(SchemaCheck.between(0, MAX_NODE_TIMER_DELAY_MS)),
    ),
  ),
  callerId: Schema.String,
  acceptedAt: Schema.Number.pipe(
    Schema.check(SchemaCheck.int()),
    Schema.check(SchemaCheck.nonNegative()),
  ),
  idempotencyKey: Schema.String,
  returnedSteer: Schema.optionalKey(Schema.Struct({ runId: Schema.String })),
  visualizationCheck: Schema.optionalKey(visualizationCheckFollowUpMarkerSchema),
}

/**
 * A starting Run's intent: its Follow-up intent snapshot plus what only a Run started on an idle
 * Session has: its settings (`modelId`, `thinkingLevel`, `runAuthorizationOverride`) and the Host's
 * `hiveWake`. A stored Follow-up decodes with the same schema; `decodeFollowUpIntent` drops those four.
 * `authorCallerId` is kept: who queued a Follow-up the desktop user adopted (`queue-adopt`).
 */
const storedIntentSchema = Schema.Struct({
  ...followUpIntentFields,
  modelId: Schema.optionalKey(Schema.String),
  thinkingLevel: Schema.optionalKey(Schema.Literals(THINKING_LEVELS)),
  runAuthorizationOverride: Schema.optionalKey(Schema.Literals(AGENT_AUTHORIZATION_MODES)),
  authorCallerId: Schema.optionalKey(Schema.String),
  hiveWake: Schema.optionalKey(Schema.Literal(true)),
  manualReportWake: Schema.optionalKey(Schema.Literal(true)),
})

export function decodeRunIntent(raw: string) {
  const { waggle, modelId, ...intent } = decodeUnknownExactOrThrow(
    storedIntentSchema,
    parseJsonUnknown(raw),
  )
  return {
    ...intent,
    ...(modelId === undefined ? {} : { modelId: SupportedModelId(modelId) }),
    ...(waggle ? { waggle: toWaggleInvocation(waggle) } : {}),
  }
}

export function decodeFollowUpIntent(raw: string) {
  const {
    modelId: _modelId,
    thinkingLevel: _thinkingLevel,
    runAuthorizationOverride: _runAuthorizationOverride,
    hiveWake: _hiveWake,
    manualReportWake: _manualReportWake,
    ...intent
  } = decodeRunIntent(raw)
  return intent
}
