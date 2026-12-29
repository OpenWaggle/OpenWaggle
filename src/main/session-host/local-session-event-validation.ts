import {
  type DecodingSchema,
  decodeUnknownExactOrThrow,
  Schema,
  unknownField,
} from '@shared/schema'
import { agentTransportUserMessageSchema } from '@shared/schemas/agent-transport-user-message'
import { worktreeLaunchProgressSchema } from '@shared/schemas/background-run'
import { desktopNotificationSchema } from '@shared/schemas/desktop-notification'
import { parallelWaggleGroupEventSchema } from '@shared/schemas/parallel-waggle'
import { sessionHostEventCursorSchema } from '@shared/schemas/session-host-event-cursor'
import {
  clientOpenUrlRequestSchema,
  gitActionProgressEventSchema,
  oauthFlowStatusSchema,
} from '@shared/schemas/session-host-machine-events'
import type {
  SessionHostEventCursor,
  SessionHostEventEnvelope,
} from '@shared/types/session-host-event'
import type { RepositoryCloneProgressPhase } from '@shared/types/repository-clone'
import { THINKING_LEVELS } from '@shared/types/settings'

const REPOSITORY_CLONE_PROGRESS_PHASES = [
  'starting',
  'counting',
  'compressing',
  'receiving',
  'resolving',
  'checking-out',
] as const satisfies readonly RepositoryCloneProgressPhase[]

const worktreeLaunchEventSchema = Schema.Union([
  Schema.Struct({ type: Schema.Literal('progress'), progress: worktreeLaunchProgressSchema }),
  Schema.Struct({ type: Schema.Literal('failure'), errorMessage: Schema.String }),
])

function decodes(schema: DecodingSchema<unknown>, value: unknown) {
  try {
    decodeUnknownExactOrThrow(schema, value)
    return true
  } catch {
    return false
  }
}

const transportEventFieldsSchema = Schema.Struct({
  type: Schema.optionalKey(Schema.Unknown),
  role: Schema.optionalKey(Schema.Unknown),
  userMessage: Schema.optionalKey(Schema.Unknown),
})

/** A JSON object: not null and not an array, which `Schema.ObjectKeyword` would also accept. */
const recordObjectSchema = Schema.declare(
  (value: unknown): value is object =>
    typeof value === 'object' && value !== null && !Array.isArray(value),
)

/** A transport event; a user message it carries must be display content, never model input. */
function isTransportEvent(value: unknown) {
  if (Array.isArray(value) || !Schema.is(transportEventFieldsSchema)(value)) return false
  if (value.type !== 'message_start' || value.userMessage === undefined) return true
  return value.role === 'user' && decodes(agentTransportUserMessageSchema, value.userMessage)
}

const transportEventSchema = Schema.declare((value: unknown): value is object =>
  isTransportEvent(value),
)
const worktreeLaunchEventExactSchema = Schema.declare((value: unknown): value is object =>
  decodes(worktreeLaunchEventSchema, value),
)
const desktopNotificationExactSchema = Schema.declare((value: unknown): value is object =>
  decodes(desktopNotificationSchema, value),
)
const clientRequestExactSchema = Schema.declare((value: unknown): value is object =>
  decodes(clientOpenUrlRequestSchema, value),
)
const oauthFlowStatusExactSchema = Schema.declare((value: unknown): value is object =>
  decodes(oauthFlowStatusSchema, value),
)
const gitActionProgressExactSchema = Schema.declare((value: unknown): value is object =>
  decodes(gitActionProgressEventSchema, value),
)

const parallelWaggleGroupEventExactSchema = Schema.declare((value: unknown): value is object =>
  decodes(parallelWaggleGroupEventSchema, value),
)

function sessionEvent<const Kind extends string, Fields extends Schema.Struct.Fields>(
  kind: Kind,
  fields: Fields,
) {
  return Schema.Struct({ kind: Schema.Literal(kind), sessionId: Schema.String, ...fields })
}

/**
 * The fields this client relies on, per event kind. The check leaves every other field of the
 * payload as the Host wrote it, so the envelope relays unchanged.
 */
const eventPayloadSchema = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal('semantic-discovery-readiness-changed'),
    readiness: Schema.Struct({ status: Schema.String }),
  }),
  Schema.Struct({
    kind: Schema.Literal('default-thinking-level-changed'),
    level: Schema.Literals(THINKING_LEVELS),
  }),
  Schema.Struct({
    kind: Schema.Literal('desktop-notification-shown'),
    notification: desktopNotificationExactSchema,
  }),
  Schema.Struct({
    kind: Schema.Literal('desktop-notification-withdrawn'),
    notificationId: Schema.String,
    revision: Schema.Number,
  }),
  Schema.Struct({
    kind: Schema.Literal('session-title-model-refused'),
    model: Schema.String,
    reason: Schema.String,
    retryAt: Schema.Number,
  }),
  Schema.Struct({
    kind: Schema.Literal('session-deletion-kept-worktree'),
    deletedSessionId: Schema.String,
    worktreePath: Schema.String,
  }),
  Schema.Struct({ kind: Schema.Literal('client-request'), request: clientRequestExactSchema }),
  Schema.Struct({
    kind: Schema.Literal('provider-sign-in-status'),
    status: oauthFlowStatusExactSchema,
  }),
  Schema.Struct({
    kind: Schema.Literal('git-operation-progress'),
    operationId: Schema.String,
    workingPath: Schema.String,
    progress: gitActionProgressExactSchema,
  }),
  Schema.Struct({
    kind: Schema.Literal('worktree-inventory-changed'),
    revision: Schema.Number,
  }),
  Schema.Struct({
    kind: Schema.Literal('memory-providers-changed'),
    change: Schema.Literals(['registered', 'unregistered', 'notes-changed']),
    providerKey: Schema.optionalKey(Schema.String),
  }),
  Schema.Struct({
    kind: Schema.Literal('change-requests-changed'),
    key: Schema.String,
    url: Schema.String,
    change: Schema.Literals(['read', 'write']),
  }),
  Schema.Struct({
    kind: Schema.Literal('issues-changed'),
    key: Schema.String,
    url: Schema.String,
    change: Schema.Literals(['read', 'write', 'create']),
  }),
  Schema.Struct({
    kind: Schema.Literal('repository-clone-progress'),
    progress: Schema.Struct({
      operationId: Schema.String,
      phase: Schema.Literals(REPOSITORY_CLONE_PROGRESS_PHASES),
      percent: Schema.NullOr(Schema.Number),
      message: Schema.String,
    }),
  }),
  Schema.Struct({
    kind: Schema.Literal('parallel-waggle-group-changed'),
    event: parallelWaggleGroupEventExactSchema,
  }),
  sessionEvent('session-transport', { event: transportEventSchema }),
  sessionEvent('session-worktree-launch', {
    model: Schema.String,
    mode: Schema.Literals(['classic', 'waggle']),
    event: worktreeLaunchEventExactSchema,
  }),
  sessionEvent('session-waggle-transport', {
    event: transportEventSchema,
    meta: recordObjectSchema,
  }),
  sessionEvent('session-waggle-turn', { event: recordObjectSchema }),
  sessionEvent('session-export-changed', {
    exportOperationId: Schema.String,
    status: Schema.String,
    progress: recordObjectSchema,
  }),
  sessionEvent('session-state-changed', {
    stateRevision: Schema.Number,
    operation: Schema.String,
  }),
  sessionEvent('session-change-requests-changed', {}),
  sessionEvent('session-issues-changed', {}),
  sessionEvent('session-list-changed', {
    change: Schema.Literals(['created', 'updated', 'archived', 'unarchived', 'deleted']),
  }),
])

const eventEnvelopeSchema = Schema.Struct({
  cursor: sessionHostEventCursorSchema,
  timestamp: Schema.Number,
  payload: eventPayloadSchema,
})

export function isSessionHostEventEnvelope(value: unknown): value is SessionHostEventEnvelope {
  return Schema.is(eventEnvelopeSchema)(value)
}

const envelopeCursorSchema = Schema.Struct({ cursor: sessionHostEventCursorSchema })

const userMessageCarrierSchema = Schema.Struct({
  payload: Schema.Struct({
    kind: Schema.Literals(['session-transport', 'session-waggle-transport']),
    event: Schema.Struct({ type: Schema.Literal('message_start'), userMessage: unknownField }),
  }),
})

/** The envelope with its transport event's user message left out, when it carries one. */
function withoutUserMessage(envelope: unknown) {
  if (!Schema.is(userMessageCarrierSchema)(envelope)) return undefined
  const { payload } = envelope
  if (payload.event.userMessage === undefined) return undefined
  const { userMessage: _userMessage, ...rest } = payload.event
  return { ...envelope, payload: { ...payload, event: rest } }
}

export type SessionHostEventDecision =
  | {
      readonly action: 'relay'
      readonly envelope: SessionHostEventEnvelope
      /** Its user message could not be decoded; the renderer places it from the Session detail. */
      readonly droppedUserMessage: boolean
    }
  | { readonly action: 'skip'; readonly cursor: SessionHostEventCursor }
  | { readonly action: 'invalid' }

/**
 * What a subscription does with one event frame.
 *
 * An event this client cannot decode is skipped past its cursor rather than failing the
 * subscription: a failed subscription resubscribes after the same cursor, gets the same event
 * again, and every Session's live events stop for as long as the Host can replay it. A user message
 * that does not decode costs only itself. Only an event without a cursor fails the subscription,
 * since nothing says where to resume.
 */
export function decideSessionHostEvent(value: unknown) {
  if (isSessionHostEventEnvelope(value)) {
    const decision: SessionHostEventDecision = {
      action: 'relay',
      envelope: value,
      droppedUserMessage: false,
    }
    return decision
  }
  if (!Schema.is(envelopeCursorSchema)(value)) {
    const decision: SessionHostEventDecision = { action: 'invalid' }
    return decision
  }
  const withoutMessage = withoutUserMessage(value)
  if (withoutMessage && isSessionHostEventEnvelope(withoutMessage)) {
    const decision: SessionHostEventDecision = {
      action: 'relay',
      envelope: withoutMessage,
      droppedUserMessage: true,
    }
    return decision
  }
  const decision: SessionHostEventDecision = {
    action: 'skip',
    cursor: { hostInstanceId: value.cursor.hostInstanceId, sequence: value.cursor.sequence },
  }
  return decision
}
