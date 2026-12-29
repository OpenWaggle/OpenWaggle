import { sessionIdSchema, supportedModelIdSchema } from '@shared/types/brand'
import { WORKSPACE_KINDS } from '@shared/types/git'
import { Schema } from '../schema'
import { backgroundRunUserMessageSchema } from './agent-transport-user-message'
import { messagePartSchema } from './message'
import {
  agentTransportAutoRetryEndEventSchema,
  agentTransportAutoRetryStartEventSchema,
  agentTransportCompactionEndEventSchema,
  agentTransportCompactionStartEventSchema,
} from './stream'

/** A Setup action terminal accepted by main and ready for renderer reconciliation. */
export const worktreeSetupActionTerminalSchema = Schema.Struct({
  terminalId: Schema.String,
  actionId: Schema.String,
  actionName: Schema.String,
  projectRoot: Schema.String,
  cwd: Schema.String,
})

/**
 * OpenWaggle-owned setup stages that run before Pi starts the task.
 *
 * The name predates local launches: a local-checkout Session reports the stages it runs too
 * (`syncing-branch`, `connecting-tools`, `starting-task`), so a first send never sits silent while
 * the Host pulls, connects MCP servers, or builds the Pi runtime.
 */
export const worktreeLaunchStageSchema = Schema.Literals([
  'preparing-workspace',
  'fetching-base',
  'checking-out-files',
  'worktree-created',
  'running-setup',
  'syncing-branch',
  'connecting-tools',
  'starting-task',
])

/**
 * The launching Session's Workspace kind. The `environment` field that carries it keeps its name
 * from before ADR 0080: the renderer saves launches in localStorage (recovery v2), and a snapshot
 * written before the rename must still decode.
 */
export const worktreeLaunchEnvironmentSchema = Schema.Literals(WORKSPACE_KINDS)

/** One visible step of a launch, in the order it started. */
export const worktreeLaunchStepSchema = Schema.Struct({
  stage: worktreeLaunchStageSchema,
  label: Schema.String,
  startedAt: Schema.Number,
  /** Set once the step is known to be done; open steps render as in progress. */
  completedAt: Schema.optionalKey(Schema.Number),
})

/** A point-in-time update produced by the worktree birth path. */
export const worktreeLaunchProgressSchema = Schema.Struct({
  stage: worktreeLaunchStageSchema,
  details: Schema.Array(Schema.String),
  /** Headline of the step this stage starts, e.g. "Pulling latest main from origin". */
  label: Schema.optionalKey(Schema.String),
  /**
   * The step runs alongside the steps already open instead of following them. Sequential steps
   * close every open step when they start; parallel ones close only through `completesStep`.
   */
  parallel: Schema.optionalKey(Schema.Boolean),
  /** Closes the open step of this stage without starting a new one. */
  completesStep: Schema.optionalKey(Schema.Boolean),
  /** The Workspace kind; the key keeps its pre-ADR 0080 name (see the schema). */
  environment: Schema.optionalKey(worktreeLaunchEnvironmentSchema),
  progressPercentage: Schema.optionalKey(Schema.Number),
  setupOutputTail: Schema.optionalKey(Schema.Array(Schema.String)),
  worktreePath: Schema.optionalKey(Schema.String),
  branch: Schema.optionalKey(Schema.String),
  baseRef: Schema.optionalKey(Schema.String),
  setupAction: Schema.optionalKey(worktreeSetupActionTerminalSchema),
})

/** Compaction and retry events needed to restore the live chat activity after reconnecting. */
export const backgroundRunActivityEventSchema = Schema.Union([
  agentTransportCompactionStartEventSchema,
  agentTransportCompactionEndEventSchema,
  agentTransportAutoRetryStartEventSchema,
  agentTransportAutoRetryEndEventSchema,
])

export const backgroundRunActivityEventsSchema = Schema.Array(backgroundRunActivityEventSchema)

/** Reconnectable state for the first-send worktree preflight card. */
export const worktreeLaunchSnapshotSchema = Schema.Struct({
  status: Schema.Literals(['running', 'complete', 'failed']),
  stage: worktreeLaunchStageSchema,
  startedAt: Schema.Number,
  updatedAt: Schema.Number,
  details: Schema.Array(Schema.String),
  /** The Workspace kind; the key keeps its pre-ADR 0080 name (see the schema). */
  environment: Schema.optionalKey(worktreeLaunchEnvironmentSchema),
  /** Labelled steps in start order; the last one is active while the launch runs. */
  steps: Schema.optionalKey(Schema.Array(worktreeLaunchStepSchema)),
  progressPercentage: Schema.optionalKey(Schema.Number),
  setupOutputTail: Schema.optionalKey(Schema.Array(Schema.String)),
  durationMs: Schema.optionalKey(Schema.Number),
  worktreePath: Schema.optionalKey(Schema.String),
  branch: Schema.optionalKey(Schema.String),
  baseRef: Schema.optionalKey(Schema.String),
  setupAction: Schema.optionalKey(worktreeSetupActionTerminalSchema),
  errorMessage: Schema.optionalKey(Schema.String),
})

export const worktreeLaunchEventPayloadSchema = Schema.Struct({
  sessionId: sessionIdSchema,
  launch: Schema.NullOr(worktreeLaunchSnapshotSchema),
})

/** The run mode for a live Pi-backed execution. */
export const runModeSchema = Schema.Literals(['classic', 'waggle'])

/** Lightweight info about an active agent run (no message content). */
export const activeAgentRunInfoSchema = Schema.Struct({
  activity: Schema.Literal('agent-run'),
  sessionId: sessionIdSchema,
  model: supportedModelIdSchema,
  mode: runModeSchema,
  startedAt: Schema.Number,
  activityEvents: backgroundRunActivityEventsSchema,
})

/** Lightweight info about a standalone manual compaction. */
export const activeCompactionInfoSchema = Schema.Struct({
  activity: Schema.Literal('compaction'),
  sessionId: sessionIdSchema,
  model: supportedModelIdSchema,
  reason: Schema.Literal('manual'),
  startedAt: Schema.Number,
})

export const activeRunInfoSchema = Schema.Union([
  activeAgentRunInfoSchema,
  activeCompactionInfoSchema,
])

/**
 * An assistant message the active Run finished streaming, retained so a reconnect (a renderer
 * reload) still shows it: a Run's messages reach the persisted transcript only when it ends.
 */
export const backgroundRunAssistantMessageSchema = Schema.Struct({
  messageId: Schema.String,
  /** When the message started streaming (Host time). */
  timestamp: Schema.Number,
  /** Its text, reasoning, tool calls and tool results, as `parts` holds the streaming one's. */
  parts: Schema.Array(messagePartSchema),
})

/** What the Host's byte caps left out of an active Run snapshot. */
export const backgroundRunDegradedSchema = Schema.Struct({
  reason: Schema.Literal('content-limit'),
  /**
   * All the caps omitted over the Run. On the GUI side it also counts streaming parts the client
   * could not decode, which mark the message cut short like the caps do.
   */
  omittedBytes: Schema.Number,
  toolCallIds: Schema.optionalKey(Schema.Array(Schema.String)),
  /** Whether the caps cut the message `parts` streams; the omissions may be an earlier one's. */
  messageCutShort: Schema.Boolean,
})

/** Full snapshot of an active agent Run, with its accumulated message parts, for reconnecting. */
export const backgroundRunSnapshotSchema = Schema.Struct({
  ...activeAgentRunInfoSchema.fields,
  /** The Run the snapshot belongs to; absent from older Hosts. */
  runId: Schema.optionalKey(Schema.String),
  messageId: Schema.optionalKey(Schema.String),
  /** When the message `parts` streams started (Host time); absent from older Hosts. */
  messageStartedAt: Schema.optionalKey(Schema.Number),
  parts: Schema.Array(messagePartSchema),
  userMessages: Schema.optionalKey(Schema.Array(backgroundRunUserMessageSchema)),
  /**
   * The Run's earlier assistant messages, complete, in order, before the one `parts` streams. One
   * the byte caps cannot hold, or one cut short by them, is left out. Absent from older Hosts.
   */
  assistantMessages: Schema.optionalKey(Schema.Array(backgroundRunAssistantMessageSchema)),
  degraded: Schema.optionalKey(backgroundRunDegradedSchema),
  worktreeLaunch: Schema.optionalKey(worktreeLaunchSnapshotSchema),
})
