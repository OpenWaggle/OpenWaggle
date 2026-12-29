import { MAX_NODE_TIMER_DELAY_MS } from '@shared/constants/time'
import { SESSION_HOST_ERROR_KINDS } from '@shared/domain/session-host-refusals'
import { decodeUnknownExactOrThrow, Schema, SchemaCheck } from '@shared/schema'
import {
  hasUniqueCollaborationItemsBy,
  hasUniqueCollaborationStrings,
  SESSION_COLLABORATION_COLLECTION_LIMIT,
} from '@shared/session-collaboration-collections'
import { AGENT_AUTHORIZATION_MODES } from '@shared/types/agent-authorization'
import {
  SESSION_LIFECYCLE_CONTRACT_VERSION,
  SESSION_LIFECYCLE_OPERATIONS,
} from '@shared/types/session-lifecycle'
import { THINKING_LEVELS } from '@shared/types/settings'
import { isValidGitBranchName } from '@shared/utils/worktree'
import { sessionAttachmentIdsSchema } from './session-attachment'
import {
  sessionInputIdSchema,
  sessionInputItemTextSchema,
  sessionInputPathSchema,
  sessionInputTextSchema,
} from './session-input'
import { sessionTitleSchema } from './session-title'

const projectPathSchema = sessionInputPathSchema

export const specializationSchema = Schema.Struct({
  modelId: Schema.optionalKey(sessionInputIdSchema),
  thinkingLevel: Schema.optionalKey(Schema.Literals(THINKING_LEVELS)),
  agentDefinitionName: Schema.optionalKey(sessionInputIdSchema),
})

const worktreeBranchNameSchema = sessionInputItemTextSchema.pipe(
  Schema.check(Schema.makeFilter(isValidGitBranchName)),
)

const newWorktreeSchema = Schema.Struct({
  mode: Schema.Literal('new-worktree'),
  baseRef: Schema.optionalKey(sessionInputItemTextSchema),
  startFromOrigin: Schema.optionalKey(Schema.Boolean),
  branch: Schema.optionalKey(worktreeBranchNameSchema),
  folderHint: Schema.optionalKey(sessionInputItemTextSchema),
  carryUncommittedChanges: Schema.optionalKey(Schema.Boolean),
})

export const launchWorkspaceSchema = Schema.Union([
  Schema.Struct({ mode: Schema.Literal('current') }),
  Schema.Struct({ mode: Schema.Literal('local') }),
  newWorktreeSchema,
  Schema.Struct({ mode: Schema.Literal('existing'), workspaceId: sessionInputIdSchema }),
])

export const spawnWorkspaceSchema = Schema.Union([
  Schema.Struct({ mode: Schema.Literal('share-parent') }),
  Schema.Struct({ mode: Schema.Literal('local') }),
  newWorktreeSchema,
])

export const forkWorkspaceSchema = Schema.Union([
  Schema.Struct({ mode: Schema.Literal('share-source') }),
  Schema.Struct({ mode: Schema.Literal('local') }),
  newWorktreeSchema,
  Schema.Struct({ mode: Schema.Literal('existing'), workspaceId: sessionInputIdSchema }),
])

export const createCommandSchema = Schema.Struct({
  operation: Schema.Literal('create'),
  projectPath: projectPathSchema,
  title: Schema.optionalKey(sessionTitleSchema),
  workspace: Schema.optionalKey(launchWorkspaceSchema),
  specialization: Schema.optionalKey(specializationSchema),
})

/**
 * Creates a Chat: a Session that belongs to no project and works in a Chat folder of its own
 * (ADR 0076). The folder is named from the first message, which this command only carries for
 * that; sending it is a separate message once the Chat exists.
 */
export const createChatCommandSchema = Schema.Struct({
  operation: Schema.Literal('create'),
  chat: Schema.Struct({ firstMessage: sessionInputTextSchema }),
  title: Schema.optionalKey(sessionTitleSchema),
  specialization: Schema.optionalKey(specializationSchema),
})

export const launchCommandSchema = Schema.Struct({
  operation: Schema.Literal('launch'),
  projectPath: projectPathSchema,
  title: Schema.optionalKey(sessionTitleSchema),
  workspace: Schema.optionalKey(launchWorkspaceSchema),
  specialization: Schema.optionalKey(specializationSchema),
  runAuthorizationOverride: Schema.optionalKey(Schema.Literals(AGENT_AUTHORIZATION_MODES)),
  objective: sessionInputTextSchema,
  attachmentIds: sessionAttachmentIdsSchema,
  interactionTimeoutMs: Schema.optionalKey(
    Schema.Number.pipe(
      Schema.check(SchemaCheck.int()),
      Schema.check(SchemaCheck.between(0, MAX_NODE_TIMER_DELAY_MS)),
    ),
  ),
})

/**
 * Launches a Chat: creates it in a Chat folder of its own, named from the objective, and starts its
 * first Run with the objective (ADR 0076). A Launch schedule with no project sends it at each run.
 */
export const launchChatCommandSchema = Schema.Struct({
  operation: Schema.Literal('launch'),
  chat: Schema.Struct({}),
  title: Schema.optionalKey(sessionTitleSchema),
  specialization: Schema.optionalKey(specializationSchema),
  runAuthorizationOverride: Schema.optionalKey(Schema.Literals(AGENT_AUTHORIZATION_MODES)),
  objective: sessionInputTextSchema,
  attachmentIds: sessionAttachmentIdsSchema,
  interactionTimeoutMs: Schema.optionalKey(
    Schema.Number.pipe(
      Schema.check(SchemaCheck.int()),
      Schema.check(SchemaCheck.between(0, MAX_NODE_TIMER_DELAY_MS)),
    ),
  ),
})

const uniqueSpecificationStringsSchema = Schema.Array(sessionInputItemTextSchema).pipe(
  Schema.check(SchemaCheck.maxItems(SESSION_COLLABORATION_COLLECTION_LIMIT)),
  Schema.check(
    Schema.makeFilter(
      (items) =>
        hasUniqueCollaborationStrings(items) || 'Delegation specification items must be unique.',
    ),
  ),
)

const delegationDependenciesSchema = Schema.Array(
  Schema.Struct({
    delegationId: sessionInputIdSchema,
    requiredState: Schema.Literals(['ready_for_review', 'accepted']),
  }),
).pipe(
  Schema.check(SchemaCheck.maxItems(SESSION_COLLABORATION_COLLECTION_LIMIT)),
  Schema.check(
    Schema.makeFilter(
      (dependencies) =>
        hasUniqueCollaborationItemsBy(dependencies, (dependency) => dependency.delegationId) ||
        'Delegation dependency IDs must be unique.',
    ),
  ),
)

export const delegationSpecificationSchema = Schema.Struct({
  objective: sessionInputTextSchema,
  deliverables: uniqueSpecificationStringsSchema,
  acceptanceCriteria: uniqueSpecificationStringsSchema,
  dependencies: delegationDependenciesSchema,
  handoffContext: Schema.optionalKey(sessionInputTextSchema),
  resourceReferences: uniqueSpecificationStringsSchema,
})

export const spawnCommandSchema = Schema.Struct({
  operation: Schema.Literal('spawn'),
  parentSessionId: sessionInputIdSchema,
  expectedParentRunId: sessionInputIdSchema,
  /** A manual title; without one the Worker is titled from its objective. */
  title: Schema.optionalKey(sessionTitleSchema),
  workspace: Schema.optionalKey(spawnWorkspaceSchema),
  specialization: Schema.optionalKey(specializationSchema),
  runAuthorizationOverride: Schema.optionalKey(Schema.Literals(AGENT_AUTHORIZATION_MODES)),
  interactionTimeoutMs: Schema.optionalKey(
    Schema.Number.pipe(
      Schema.check(SchemaCheck.int()),
      Schema.check(SchemaCheck.between(0, MAX_NODE_TIMER_DELAY_MS)),
    ),
  ),
  attachmentIds: Schema.optionalKey(sessionAttachmentIdsSchema),
  delegation: delegationSpecificationSchema,
})

export const forkCommandSchema = Schema.Struct({
  operation: Schema.Literal('fork'),
  sourceSessionId: sessionInputIdSchema,
  targetNodeId: Schema.optionalKey(sessionInputIdSchema),
  position: Schema.optionalKey(Schema.Literals(['before', 'at'])),
  title: Schema.optionalKey(sessionTitleSchema),
  workspace: Schema.optionalKey(forkWorkspaceSchema),
})

export const sessionLifecycleCommandSchema = Schema.Union([
  createCommandSchema,
  createChatCommandSchema,
  forkCommandSchema,
  launchCommandSchema,
  launchChatCommandSchema,
  spawnCommandSchema,
])

export const sessionLifecycleRequestSchema = Schema.Struct({
  contractVersion: Schema.Literal(SESSION_LIFECYCLE_CONTRACT_VERSION),
  requestId: sessionInputIdSchema,
  idempotencyKey: sessionInputIdSchema,
  command: sessionLifecycleCommandSchema,
})

const createdRootSchema = Schema.Struct({
  operation: Schema.Literal('create'),
  effect: Schema.Literal('created-root'),
  sessionId: Schema.String,
  workspaceId: Schema.String,
})

const launchedRootSchema = Schema.Struct({
  operation: Schema.Literal('launch'),
  effect: Schema.Literal('launched-root'),
  sessionId: Schema.String,
  runId: Schema.String,
  workspaceId: Schema.String,
})

const forkedSessionSchema = Schema.Struct({
  operation: Schema.Literal('fork'),
  effect: Schema.Literal('forked-session'),
  sessionId: Schema.String,
  sourceSessionId: Schema.String,
  sourceNodeId: Schema.String,
  position: Schema.Literals(['before', 'at']),
  workspaceId: Schema.String,
  editorText: Schema.optionalKey(Schema.String),
})

const spawnedWorkerSchema = Schema.Struct({
  operation: Schema.Literal('spawn'),
  effect: Schema.Literal('spawned-worker'),
  sessionId: Schema.String,
  runId: Schema.String,
  workspaceId: Schema.String,
  parentSessionId: Schema.String,
  parentRunId: Schema.String,
  hiveRootSessionId: Schema.String,
  depth: Schema.Number.pipe(
    Schema.check(SchemaCheck.int()),
    Schema.check(SchemaCheck.nonNegative()),
  ),
  delegationId: Schema.String,
  derivedGrantId: Schema.String,
})

const rejectedSchema = Schema.Struct({
  operation: Schema.Literals(SESSION_LIFECYCLE_OPERATIONS),
  effect: Schema.Literal('rejected'),
  code: Schema.String,
  /** The kind of refusal, from the Session Host's refusal table (ADR 0063). */
  kind: Schema.Literals(SESSION_HOST_ERROR_KINDS),
  retryable: Schema.Boolean,
  parentConcurrencyLimit: Schema.optionalKey(
    Schema.Number.pipe(Schema.check(SchemaCheck.int()), Schema.check(SchemaCheck.positive())),
  ),
  parentRunningChildren: Schema.optionalKey(
    Schema.Number.pipe(Schema.check(SchemaCheck.int()), Schema.check(SchemaCheck.nonNegative())),
  ),
  /** The Host's ceiling on Runs of agents' work; it never refuses a Run the person starts. */
  hostRunCeiling: Schema.optionalKey(
    Schema.Number.pipe(Schema.check(SchemaCheck.int()), Schema.check(SchemaCheck.positive())),
  ),
  /** Active Runs of agents' work across the Host when the request was refused. */
  hostActiveRuns: Schema.optionalKey(
    Schema.Number.pipe(Schema.check(SchemaCheck.int()), Schema.check(SchemaCheck.nonNegative())),
  ),
})

export const sessionLifecycleOutcomeSchema = Schema.Union([
  createdRootSchema,
  forkedSessionSchema,
  launchedRootSchema,
  spawnedWorkerSchema,
  rejectedSchema,
])

export const sessionLifecycleResponseSchema = Schema.Struct({
  contractVersion: Schema.Literal(SESSION_LIFECYCLE_CONTRACT_VERSION),
  requestId: Schema.String,
  idempotencyKey: Schema.String,
  replayed: Schema.Boolean,
  outcome: sessionLifecycleOutcomeSchema,
})

export function decodeSessionLifecycleRequest(value: unknown) {
  return decodeUnknownExactOrThrow(sessionLifecycleRequestSchema, value)
}

export function decodeSessionLifecycleResponse(value: unknown) {
  return decodeUnknownExactOrThrow(sessionLifecycleResponseSchema, value)
}

export function decodeSessionLifecycleOutcome(value: unknown) {
  return decodeUnknownExactOrThrow(sessionLifecycleOutcomeSchema, value)
}
