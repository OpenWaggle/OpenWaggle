/**
 * The Parallel Waggle operations a caller other than the window runs (v1.1, ADR 0100, ADR 0106):
 * the `openwaggle waggle` CLI, the `openwaggle_waggle` MCP tool and the `hive` tool's Parallel
 * Waggle action send one of these to the Session Host as the `parallel-waggle-v1` contract. It is
 * a Session Control style contract, authorized as launching a Session is, not a Host UI channel of
 * the window. The group commands it runs are the window's own (`./parallel-waggle-commands`).
 */
import {
  MAX_ATTEMPTS_PER_GROUP,
  MAX_ATTEMPTS_PER_MODEL,
  MIN_ATTEMPTS_PER_MODEL,
  MIN_FUSION_SOURCES,
  PARALLEL_WAGGLE_LINEUP_REFERENCE_MAX_LENGTH,
  PARALLEL_WAGGLE_OPERATIONS,
  PARALLEL_WAGGLE_OPERATIONS_CONTRACT_VERSION,
  PARALLEL_WAGGLE_READ_REPLY_MAX_LENGTH,
} from '@shared/constants/parallel-waggle'
import { decodeUnknownExactOrThrow, Schema, SchemaCheck } from '@shared/schema'
import { SESSION_HOST_ERROR_KINDS } from '@shared/domain/session-host-refusals'
import { sessionIdSchema } from '@shared/types/brand'
import { SESSION_QUERY_MAX_WAIT_MS } from '@shared/types/session-wait'
import {
  boundedText,
  parallelWaggleFusionSettingsSchema,
  parallelWaggleGroupIdSchema,
  parallelWaggleGroupSummarySchema,
  parallelWaggleModelSchema,
  parallelWaggleWorkspaceModeSchema,
  thinkingLevelSchema,
} from './parallel-waggle'
import { parallelWaggleKeepAppliedOutcomeSchema } from './parallel-waggle-commands'
import {
  sessionInputIdSchema,
  sessionInputPathSchema,
  sessionInputTextSchema,
} from './session-input'
import { sessionTitleSchema } from './session-title'

/**
 * A model of `run`: `thinkingLevel` and `attempts` are optional, and a model named without them
 * runs once at the default thinking level.
 */
export const parallelWaggleRunModelSchema = Schema.Struct({
  model: parallelWaggleModelSchema,
  thinkingLevel: Schema.optionalKey(thinkingLevelSchema),
  attempts: Schema.optionalKey(
    Schema.Number.pipe(
      Schema.check(SchemaCheck.int()),
      Schema.check(SchemaCheck.between(MIN_ATTEMPTS_PER_MODEL, MAX_ATTEMPTS_PER_MODEL)),
    ),
  ),
})

const runModelsSchema = Schema.Array(parallelWaggleRunModelSchema).pipe(
  Schema.check(SchemaCheck.minItems(1)),
  Schema.check(SchemaCheck.maxItems(MAX_ATTEMPTS_PER_GROUP)),
)

/**
 * Starts a Parallel Waggle. Models come from `models`, else from the Lineup `lineup` names (a name
 * or an id), else from the default Lineup. `fromSession` asks other models about a message of an
 * existing Session (Ask other models, decision 7): the Session joins as an Attempt, and each new
 * Attempt forks just before the message and gets it again.
 */
export const parallelWaggleRunCommandSchema = Schema.Struct({
  operation: Schema.Literal('run'),
  /** A replay with the same key returns the group it made; the Host makes one when left out. */
  idempotencyKey: Schema.optionalKey(sessionInputIdSchema),
  /** The message every Attempt gets. Left out, it is the message `fromSession` points at. */
  prompt: Schema.optionalKey(sessionInputTextSchema),
  /** The project folder the Attempts work in. `fromSession` takes it from the Session. */
  projectPath: Schema.optionalKey(
    sessionInputPathSchema.pipe(Schema.check(SchemaCheck.minLength(1))),
  ),
  models: Schema.optionalKey(runModelsSchema),
  lineup: Schema.optionalKey(
    boundedText(PARALLEL_WAGGLE_LINEUP_REFERENCE_MAX_LENGTH).pipe(
      Schema.check(SchemaCheck.minLength(1)),
    ),
  ),
  fromSession: Schema.optionalKey(sessionIdSchema),
  /** The user message to ask about; the Session's latest one when left out. */
  messageNodeId: Schema.optionalKey(sessionInputIdSchema),
  workspace: Schema.optionalKey(parallelWaggleWorkspaceModeSchema),
  fusion: Schema.optionalKey(parallelWaggleFusionSettingsSchema),
  title: Schema.optionalKey(sessionTitleSchema),
})

/** Waits until the group is settled (no member running, no automatic Fusion pending) or the time ends. */
export const parallelWaggleWaitCommandSchema = Schema.Struct({
  operation: Schema.Literal('wait'),
  groupId: parallelWaggleGroupIdSchema,
  timeoutMs: Schema.optionalKey(
    Schema.Number.pipe(
      Schema.check(SchemaCheck.int()),
      Schema.check(SchemaCheck.between(0, SESSION_QUERY_MAX_WAIT_MS)),
    ),
  ),
})

export const parallelWaggleReadCommandSchema = Schema.Struct({
  operation: Schema.Literal('read'),
  groupId: parallelWaggleGroupIdSchema,
})

/** Starts a Fusion over finished members, named by their Session ids; all finished Attempts when none. */
export const parallelWaggleFuseCommandSchema = Schema.Struct({
  operation: Schema.Literal('fuse'),
  idempotencyKey: Schema.optionalKey(sessionInputIdSchema),
  groupId: parallelWaggleGroupIdSchema,
  sessionIds: Schema.optionalKey(
    Schema.Array(sessionIdSchema).pipe(Schema.check(SchemaCheck.minItems(MIN_FUSION_SOURCES))),
  ),
  /** The Fusion model; the group's own, else the default one, when left out. */
  model: Schema.optionalKey(parallelWaggleModelSchema),
  thinkingLevel: Schema.optionalKey(thinkingLevelSchema),
})

/** Promotes one member's Session and archives every other active member. */
export const parallelWaggleKeepCommandSchema = Schema.Struct({
  operation: Schema.Literal('keep'),
  groupId: parallelWaggleGroupIdSchema,
  sessionId: sessionIdSchema,
  removeOtherWorktrees: Schema.optionalKey(Schema.Boolean),
})

export const parallelWaggleListCommandSchema = Schema.Struct({ operation: Schema.Literal('list') })

export const parallelWaggleArchiveCommandSchema = Schema.Struct({
  operation: Schema.Literal('archive'),
  groupId: parallelWaggleGroupIdSchema,
})

export const parallelWaggleRenameCommandSchema = Schema.Struct({
  operation: Schema.Literal('rename'),
  groupId: parallelWaggleGroupIdSchema,
  title: sessionTitleSchema,
})

/** Sends the prompt again to an Attempt whose first Run failed before it was sent. */
export const parallelWaggleRetryCommandSchema = Schema.Struct({
  operation: Schema.Literal('retry'),
  sessionId: sessionIdSchema,
})

export const parallelWaggleOperationCommandSchema = Schema.Union([
  parallelWaggleRunCommandSchema,
  parallelWaggleWaitCommandSchema,
  parallelWaggleReadCommandSchema,
  parallelWaggleFuseCommandSchema,
  parallelWaggleKeepCommandSchema,
  parallelWaggleListCommandSchema,
  parallelWaggleArchiveCommandSchema,
  parallelWaggleRenameCommandSchema,
  parallelWaggleRetryCommandSchema,
])

export const parallelWaggleOperationRequestSchema = Schema.Struct({
  contractVersion: Schema.Literal(PARALLEL_WAGGLE_OPERATIONS_CONTRACT_VERSION),
  requestId: sessionInputIdSchema,
  command: parallelWaggleOperationCommandSchema,
})

// ── Outcomes ───────────────────────────────────────────────────────────────────────────────────

/** One member's latest reply, as long as `PARALLEL_WAGGLE_READ_REPLY_MAX_LENGTH` allows. */
export const parallelWaggleMemberReplySchema = Schema.Struct({
  sessionId: sessionIdSchema,
  reply: Schema.NullOr(boundedText(PARALLEL_WAGGLE_READ_REPLY_MAX_LENGTH)),
  /** The reply was cut to the limit. */
  truncated: Schema.Boolean,
})

/** `run` started the group: its summary, and the Sessions the command made or joined. */
export const parallelWaggleStartedOutcomeSchema = Schema.Struct({
  effect: Schema.Literal('started'),
  groupId: parallelWaggleGroupIdSchema,
  group: Schema.NullOr(parallelWaggleGroupSummarySchema),
  createdSessionIds: Schema.Array(sessionIdSchema),
  /** The Session `fromSession` named, which joined as an Attempt. */
  joinedSessionId: Schema.optionalKey(sessionIdSchema),
})

/** `read` and `wait`: the group now, with every member's latest reply. */
export const parallelWaggleGroupOutcomeSchema = Schema.Struct({
  effect: Schema.Literal('group'),
  group: parallelWaggleGroupSummarySchema,
  /** No member is preparing or running, and no automatic Fusion is still to start. */
  settled: Schema.Boolean,
  /** A `wait` ended because its time ran out before the group settled. */
  timedOut: Schema.Boolean,
  replies: Schema.Array(parallelWaggleMemberReplySchema),
})

/** `fuse`, `rename`, `archive` and `retry`: the group afterwards, null once it is no longer one. */
export const parallelWaggleChangedOutcomeSchema = Schema.Struct({
  effect: Schema.Literal('changed'),
  group: Schema.NullOr(parallelWaggleGroupSummarySchema),
  createdSessionIds: Schema.Array(sessionIdSchema),
})

export const parallelWaggleListedOutcomeSchema = Schema.Struct({
  effect: Schema.Literal('listed'),
  groups: Schema.Array(parallelWaggleGroupSummarySchema),
})

/** `keep`: the Session that stayed, and what happened to the other members' worktrees. */
export const parallelWaggleKeptOutcomeSchema = Schema.Struct({
  effect: Schema.Literal('kept'),
  keptSessionId: sessionIdSchema,
  worktrees: parallelWaggleKeepAppliedOutcomeSchema.fields.worktrees,
})

export const parallelWaggleRejectedOutcomeSchema = Schema.Struct({
  effect: Schema.Literal('rejected'),
  /** A Parallel Waggle refusal code, or a Session Host one such as `capability_denied`. */
  code: Schema.String.pipe(Schema.check(SchemaCheck.minLength(1))),
  kind: Schema.Literals(SESSION_HOST_ERROR_KINDS),
  /** A sentence for the caller. */
  message: Schema.String.pipe(Schema.check(SchemaCheck.minLength(1))),
})

export const parallelWaggleOperationOutcomeSchema = Schema.Union([
  parallelWaggleStartedOutcomeSchema,
  parallelWaggleGroupOutcomeSchema,
  parallelWaggleChangedOutcomeSchema,
  parallelWaggleListedOutcomeSchema,
  parallelWaggleKeptOutcomeSchema,
  parallelWaggleRejectedOutcomeSchema,
])

export const parallelWaggleOperationResponseSchema = Schema.Struct({
  contractVersion: Schema.Literal(PARALLEL_WAGGLE_OPERATIONS_CONTRACT_VERSION),
  requestId: sessionInputIdSchema,
  operation: Schema.Literals(PARALLEL_WAGGLE_OPERATIONS),
  outcome: parallelWaggleOperationOutcomeSchema,
})

export function decodeParallelWaggleOperationResponse(value: unknown) {
  return decodeUnknownExactOrThrow(parallelWaggleOperationResponseSchema, value)
}
