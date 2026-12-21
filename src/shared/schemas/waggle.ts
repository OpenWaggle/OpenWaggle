import {
  isProviderQualifiedWaggleModel,
  isWaggleInheritedModel,
  LEGACY_WAGGLE_STOP_CONDITIONS,
  MAX_LEGACY_WAGGLE_MAX_TURNS_SAFETY,
  MAX_WAGGLE_MAX_TURNS,
  MIN_LEGACY_WAGGLE_MAX_TURNS_SAFETY,
  MIN_WAGGLE_MAX_TURNS,
  WAGGLE_AGENT_COLORS,
  WAGGLE_COLLABORATION_MODES,
  WAGGLE_INHERIT_MODEL,
  waggleStopConfigFromLegacy,
} from '@openwaggle/waggle-core'
import { SchemaTransformation } from 'effect'
import { Schema, type SchemaType, SchemaCheck } from '@shared/schema'
import { SupportedModelId, supportedModelIdSchema, wagglePresetIdSchema } from '@shared/types/brand'
import {
  createWaggleModelBinding,
  type WaggleConfig,
  type WaggleHandoffRequest,
  type WaggleInvocation,
} from '@shared/types/waggle'
import {
  sessionInputIdSchema,
  sessionInputItemTextSchema,
  sessionInputTextSchema,
} from './session-input'

function validateWaggleModelBinding(value: string) {
  return isWaggleInheritedModel(value) || isProviderQualifiedWaggleModel(value)
    ? true
    : `model must be ${WAGGLE_INHERIT_MODEL} or a provider/model id.`
}

export const waggleAgentColorSchema = Schema.Literals(WAGGLE_AGENT_COLORS)
export const waggleCollaborationModeSchema = Schema.Literals(WAGGLE_COLLABORATION_MODES)

/**
 * A slot's model as the wire carries it: the inherited model or a provider-qualified model id. It
 * decodes to a plain string because the Session control and Session Host protocol schemas are still
 * annotated with their wire types; `toWaggleConfig` brands it at the main-process boundary.
 */ export const waggleModelBindingSchema = sessionInputIdSchema.pipe(
  Schema.check(Schema.makeFilter(validateWaggleModelBinding)),
)

/** A persisted Waggle message's turn metadata: the single source of `WaggleMessageMetadata`. */
export const waggleMetadataSchema = Schema.Struct({
  agentIndex: Schema.Number,
  agentLabel: sessionInputItemTextSchema,
  agentColor: waggleAgentColorSchema,
  agentModel: Schema.optionalKey(
    sessionInputIdSchema.pipe(Schema.fromBrand('SupportedModelId', SupportedModelId)),
  ),
  turnNumber: Schema.Number,
  /** Unique ID for this waggle session. Groups turns that belong to the same waggle run. */
  sessionId: Schema.optionalKey(sessionInputIdSchema),
})

export const waggleAgentSlotSchema = Schema.Struct({
  label: sessionInputItemTextSchema,
  model: waggleModelBindingSchema,
  roleDescription: sessionInputItemTextSchema,
  color: waggleAgentColorSchema,
})

/** The current stop config: the turn limit is always enforced, early agreement is a switch. */
const currentWaggleStopConfigSchema = Schema.Struct({
  stopEarlyOnAgreement: Schema.Boolean,
  maxTurns: Schema.Number.pipe(
    Schema.check(SchemaCheck.int()),
    Schema.check(SchemaCheck.greaterThanOrEqualTo(MIN_WAGGLE_MAX_TURNS)),
    Schema.check(SchemaCheck.lessThanOrEqualTo(MAX_WAGGLE_MAX_TURNS)),
  ),
})

/** What older versions stored: `consensus` or `user-stop`, and a 1 to 100 turn limit. */
const legacyWaggleStopConfigSchema = Schema.Struct({
  primary: Schema.Literals(LEGACY_WAGGLE_STOP_CONDITIONS),
  maxTurnsSafety: Schema.Number.pipe(
    Schema.check(SchemaCheck.int()),
    Schema.check(SchemaCheck.greaterThanOrEqualTo(MIN_LEGACY_WAGGLE_MAX_TURNS_SAFETY)),
    Schema.check(SchemaCheck.lessThanOrEqualTo(MAX_LEGACY_WAGGLE_MAX_TURNS_SAFETY)),
  ),
})

/**
 * Decodes the current shape and, on read, the legacy one (`consensus` becomes
 * `stopEarlyOnAgreement: true`, `user-stop` false, the turn limit clamped to 2 to 20), so a
 * stored preset, Session config or queued message from an older version still loads. It always
 * encodes the current shape.
 */
export const waggleStopConfigSchema = Schema.Union([
  currentWaggleStopConfigSchema,
  legacyWaggleStopConfigSchema,
]).pipe(
  Schema.decodeTo(
    Schema.toType(currentWaggleStopConfigSchema),
    SchemaTransformation.transform({
      decode: (value) =>
        'primary' in value
          ? waggleStopConfigFromLegacy(value.primary, value.maxTurnsSafety)
          : value,
      encode: (value) => value,
    }),
  ),
)

export const waggleConfigSchema = Schema.Struct({
  mode: waggleCollaborationModeSchema,
  agents: Schema.Tuple([waggleAgentSlotSchema, waggleAgentSlotSchema]),
  stop: waggleStopConfigSchema,
})

export const waggleInvocationSourceSchema = Schema.Literals(['user', 'agent'])

export const waggleInvocationMetadataSchema = Schema.Struct({
  presetId: sessionInputIdSchema,
  presetName: sessionInputItemTextSchema,
  source: waggleInvocationSourceSchema,
})

export const waggleInvocationSchema = Schema.Struct({
  ...waggleInvocationMetadataSchema.fields,
  config: waggleConfigSchema,
})

export const waggleHandoffRequestSchema = Schema.Struct({
  kind: Schema.Literal('waggle-handoff'),
  ...waggleInvocationSchema.fields,
  prompt: sessionInputTextSchema,
})

/*
 * The domain forms the main process and renderer use once a model binding is branded. Each is the
 * wire schema above with the binding (and a preset's id) branded; `toWaggleConfig` and its
 * siblings make one from the other.
 */
const brandedWaggleModelBindingSchema = Schema.Union([
  Schema.Literal(WAGGLE_INHERIT_MODEL),
  supportedModelIdSchema,
])

export const waggleAgentSlotDomainSchema = Schema.Struct({
  ...waggleAgentSlotSchema.fields,
  model: brandedWaggleModelBindingSchema,
})

export const waggleConfigDomainSchema = Schema.Struct({
  ...waggleConfigSchema.fields,
  agents: Schema.Tuple([waggleAgentSlotDomainSchema, waggleAgentSlotDomainSchema]),
})

export const waggleInvocationDomainSchema = Schema.Struct({
  ...waggleInvocationMetadataSchema.fields,
  config: waggleConfigDomainSchema,
})

export const waggleHandoffRequestDomainSchema = Schema.Struct({
  ...waggleHandoffRequestSchema.fields,
  config: waggleConfigDomainSchema,
})

export function toWaggleConfig(input: SchemaType<typeof waggleConfigSchema>) {
  const config: WaggleConfig = {
    ...input,
    agents: [
      { ...input.agents[0], model: createWaggleModelBinding(input.agents[0].model) },
      { ...input.agents[1], model: createWaggleModelBinding(input.agents[1].model) },
    ],
  }
  return config
}

export function toWaggleInvocation(input: SchemaType<typeof waggleInvocationSchema>) {
  const invocation: WaggleInvocation = { ...input, config: toWaggleConfig(input.config) }
  return invocation
}

export function toWaggleHandoffRequest(input: SchemaType<typeof waggleHandoffRequestSchema>) {
  const request: WaggleHandoffRequest = { ...input, config: toWaggleConfig(input.config) }
  return request
}

export const wagglePresetSchema = Schema.Struct({
  id: sessionInputIdSchema,
  name: sessionInputItemTextSchema,
  description: sessionInputTextSchema,
  config: waggleConfigSchema,
  isBuiltIn: Schema.Boolean,
  createdAt: Schema.Number,
  updatedAt: Schema.Number,
})

export const wagglePresetDomainSchema = Schema.Struct({
  ...wagglePresetSchema.fields,
  id: wagglePresetIdSchema,
  config: waggleConfigDomainSchema,
})
