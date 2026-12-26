import { Schema } from '@shared/schema'
import { sessionIdSchema } from '@shared/types/brand'
import { THINKING_LEVELS } from '@shared/types/settings'
import { authorizationScopeKeySchema, jsonValueSchema } from './validation'

export const thinkingLevelSchema = Schema.Literals(THINKING_LEVELS)

/** The single source of the Agent loop interaction types in `@shared/types/agent-loop-interaction`. */
export const agentLoopInteractionKindSchema = Schema.Literals([
  'confirm',
  'select',
  'input',
  'editor',
  'notify',
  'custom',
])

export const agentLoopInteractionStatusSchema = Schema.Literals([
  'pending',
  'resolved',
  'cancelled',
  'errored',
])

export const agentLoopInteractionSourceSchema = Schema.Literal('pi-ui')

export const agentLoopNotifyLevelSchema = Schema.Literals(['info', 'warning', 'error'])

/**
 * Why a confirmation is being asked.
 *
 * Declared where the request is raised, never inferred from the wording, so a copy edit cannot
 * silently change what an access mode is allowed to answer.
 *
 * - `authorization`: the agent asks to act itself inside this workspace and session. The only
 *   purpose full access may answer.
 * - `user-input`: a question addressed to the user. Nothing may answer it for them.
 * - `disclosure`: exists to tell the user who is asking and for what, before they supply it.
 * - `external-navigation`: continues outside the application, at a destination the agent or a
 *   third party chose.
 */
export const agentLoopConfirmPurposeSchema = Schema.Literals([
  'authorization',
  'user-input',
  'disclosure',
  'external-navigation',
])

/**
 * Who may answer an interaction, set by the Host where the request is raised and never by the
 * agent's tool input. Absent, any caller holding the capability may answer (`sessions:respond`,
 * or `sessions:approve` for an authorization). `person`: only a person, from the desktop app's
 * window (later also a Paired client); the Host refuses an answer from a Session agent, the CLI,
 * an MCP client or itself, so no Authorization mode answers it either. Note approvals (ADR 0088,
 * amended 2026-12-16) and usage-limit pauses (ADR 0092, revision 38) ask for a person. Revision 37.
 */
export const agentLoopInteractionRespondentsSchema = Schema.Literal('person')

/** The fields every interaction carries, without its `kind`. */
export const agentLoopInteractionBaseFields = {
  interactionId: Schema.String,
  sessionId: sessionIdSchema,
  runId: Schema.String,
  source: agentLoopInteractionSourceSchema,
  createdAt: Schema.Number,
  timeoutMs: Schema.optionalKey(Schema.Number),
  respondents: Schema.optionalKey(agentLoopInteractionRespondentsSchema),
}

export const agentLoopInteractionBaseSchema = Schema.Struct({
  ...agentLoopInteractionBaseFields,
  kind: agentLoopInteractionKindSchema,
})

/**
 * A note mutation that waits for the user's approval (#622 decision 15, ADR 0088): the agent asked
 * to save a Note, or to remove some, in a Run that read outside content, or the user asked to
 * approve every save. `text` is the note to save, or the notes to remove one per line; `reason` is
 * the line that says why it asks; `replaces`, the text of the notes a correction replaces;
 * `details`, the agent's details a save keeps with the note, shown so the user approves what is
 * saved. Only a save's text can be edited before it is approved.
 */
export const agentLoopNoteApprovalSchema = Schema.Struct({
  change: Schema.Literals(['save', 'remove']),
  text: Schema.String,
  reason: Schema.String,
  replaces: Schema.optionalKey(Schema.Array(Schema.String)),
  details: Schema.optionalKey(Schema.String),
})

/**
 * A Run a provider's usage limit or exhausted credits stopped, waiting for the person (ADR 0092).
 * `provider` and `model` name the limited provider and the model that hit it; `choices` are the
 * models the person may continue on (`usageLimitModelChoices`), none preselected; `thinkingLevel`
 * is the Run's current thinking level when paused and `choiceThinkingLevels` lists the levels each
 * offered model supports (revision 40, #689); `resetsAt` is when the provider said the limit
 * resets, absent when it did not say, which hides Wait for reset; `resumesAt` is when the Host
 * settles the pause itself with Wait for reset if "Resume runs when a usage limit resets" is on
 * then (revision 41, #735): set for a provider usage limit whose reset was still ahead when the
 * pause opened, whatever the setting says, and never for credits; `providerMessage` is the
 * provider's own text.
 */
export const agentLoopUsageLimitPauseSchema = Schema.Struct({
  limit: Schema.Literals(['usage-limit-reached', 'insufficient-credits']),
  provider: Schema.String,
  providerName: Schema.String,
  model: Schema.String,
  choices: Schema.Array(Schema.String),
  thinkingLevel: Schema.optionalKey(thinkingLevelSchema),
  choiceThinkingLevels: Schema.optionalKey(
    Schema.Record(Schema.String, Schema.Array(thinkingLevelSchema)),
  ),
  resetsAt: Schema.optionalKey(Schema.Number),
  resumesAt: Schema.optionalKey(Schema.Number),
  providerMessage: Schema.optionalKey(Schema.String),
})

export const agentLoopConfirmInteractionSchema = Schema.Struct({
  ...agentLoopInteractionBaseFields,
  kind: Schema.Literal('confirm'),
  title: Schema.String,
  message: Schema.String,
  purpose: agentLoopConfirmPurposeSchema,
  /** Present only for `authorization`, naming what a kept approval would cover. */
  scopeKey: Schema.optionalKey(authorizationScopeKeySchema),
  /** Present only for a note mutation's approval, with the `user-input` purpose (revision 37). */
  note: Schema.optionalKey(agentLoopNoteApprovalSchema),
  /** Present only for a usage-limit pause, with the `user-input` purpose (revision 38). */
  usageLimit: Schema.optionalKey(agentLoopUsageLimitPauseSchema),
})

export const agentLoopSelectInteractionSchema = Schema.Struct({
  ...agentLoopInteractionBaseFields,
  kind: Schema.Literal('select'),
  title: Schema.String,
  choices: Schema.Array(Schema.String),
})

export const agentLoopInputInteractionSchema = Schema.Struct({
  ...agentLoopInteractionBaseFields,
  kind: Schema.Literal('input'),
  title: Schema.String,
  placeholder: Schema.optionalKey(Schema.String),
})

export const agentLoopEditorInteractionSchema = Schema.Struct({
  ...agentLoopInteractionBaseFields,
  kind: Schema.Literal('editor'),
  title: Schema.String,
  prefill: Schema.optionalKey(Schema.String),
})

export const agentLoopNotifyInteractionSchema = Schema.Struct({
  ...agentLoopInteractionBaseFields,
  kind: Schema.Literal('notify'),
  message: Schema.String,
  level: agentLoopNotifyLevelSchema,
})

export const agentLoopCustomInteractionRendererSchema = Schema.Struct({
  kind: Schema.Literal('pi-tui-custom'),
  supported: Schema.Literal(false),
  overlay: Schema.optionalKey(Schema.Boolean),
})

export const agentLoopCustomInteractionSchema = Schema.Struct({
  ...agentLoopInteractionBaseFields,
  kind: Schema.Literal('custom'),
  customType: Schema.String,
  payload: Schema.optionalKey(jsonValueSchema),
  renderer: agentLoopCustomInteractionRendererSchema,
})

export const agentLoopInteractionSchema = Schema.Union([
  agentLoopConfirmInteractionSchema,
  agentLoopSelectInteractionSchema,
  agentLoopInputInteractionSchema,
  agentLoopEditorInteractionSchema,
  agentLoopNotifyInteractionSchema,
  agentLoopCustomInteractionSchema,
])

export const agentLoopInteractionErrorCodeSchema = Schema.Literals([
  'interaction-not-found',
  'interaction-mismatch',
  'invalid-response-payload',
  'custom-renderer-unavailable',
  'interaction-timeout',
  // An interaction only a person may answer, answered by an agent, the CLI, MCP or the Host
  // (revision 37).
  'interaction-requires-person',
])

export const agentLoopInteractionSubmitResultSchema = Schema.Union([
  Schema.Struct({
    ok: Schema.Literal(true),
    interactionId: Schema.String,
    status: agentLoopInteractionStatusSchema,
  }),
  Schema.Struct({
    ok: Schema.Literal(false),
    error: Schema.Struct({ code: agentLoopInteractionErrorCodeSchema, message: Schema.String }),
  }),
])
