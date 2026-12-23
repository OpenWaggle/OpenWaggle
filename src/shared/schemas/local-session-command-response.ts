import { Schema, unknownField } from '@shared/schema'
import { desktopServiceResponseSchema } from './desktop-service'
import { hostUiV1ResultSchema } from './host-ui-protocol'
import { localHostResponseSchema } from './local-host'
import { localSessionProfileManagementResponseSchema } from './local-session-profile-management'
import { localUpdateResponseSchema } from './local-update'
import { parallelWaggleOperationResponseSchema } from './parallel-waggle-operations'
import { scheduledTasksResponseSchema } from './scheduled-task-records'
import { sessionControlMutationResponseSchema } from './session-control'
import { sessionHostEventCursorSchema } from './session-host-event-cursor'
import { sessionLifecycleResponseSchema } from './session-lifecycle'
import { preparedAttachmentSchema } from './validation'
import type { ContextCompactionResult } from '@shared/types/context-usage'
import { SESSION_WAGGLE_CONTRACT_VERSION } from '@shared/types/local-session-waggle'
import {
  SESSION_QUERY_CONTRACT_VERSION,
  type SessionQueryOutcome,
} from '@shared/types/session-query'

/**
 * Responses the Local Session client receives, one schema per command contract, and
 * `localSessionCommandResultSchema`, the result union `LocalSessionCommandResult` is inferred from.
 */

const LOCAL_UI_EFFECTS = [
  'pinned',
  'unpinned',
  'pin-moved',
  'interrupted-run-dismissed',
  'tree-navigated',
  'branch-renamed',
  'branch-archived',
  'branch-restored',
  'tree-ui-state-updated',
  'session-deleted',
  'follow-up-edit-hold-renewed',
  'follow-up-edit-hold-lost',
  'moved-to-project',
] as const

export const localAttachmentsResponseSchema = Schema.Struct({
  requestId: Schema.String,
  attachments: Schema.Array(preparedAttachmentSchema),
})

export const localUiResponseSchema = Schema.Struct({
  requestId: Schema.String,
  effect: Schema.Literals(LOCAL_UI_EFFECTS),
  sessionId: Schema.String,
  navigation: Schema.optionalKey(
    Schema.Struct({
      editorText: Schema.optionalKey(Schema.String),
      cancelled: Schema.Boolean,
    }),
  ),
  /** For a renewed Follow-up edit hold: its new expiry (Host clock). */
  leaseExpiresAt: Schema.optionalKey(Schema.Number),
  /**
   * For a deleted Session: the Chat folder it owned that stayed where it was, because the Trash
   * refused it or another Session works in it (ADR 0076).
   */
  keptChatFolderPath: Schema.optionalKey(Schema.String),
  /**
   * For a deleted Session: its managed worktree folder, left on disk because the Session's project
   * folder no longer exists (#634). Its Workspace is forgotten (ADR 0010).
   */
  keptWorktreePath: Schema.optionalKey(Schema.String),
})

const sessionQueryOutcomeHeaderSchema = Schema.Struct({ operation: Schema.String })

/**
 * The query outcome union is the Host's own read model; the client checks that it names an
 * operation and keeps the rest as the Host wrote it.
 */
const sessionQueryOutcomeSchema = Schema.declare(
  (value: unknown): value is SessionQueryOutcome =>
    Schema.is(sessionQueryOutcomeHeaderSchema)(value),
  { identifier: 'SessionQueryOutcome' },
)

export const sessionQueryResponseSchema = Schema.Struct({
  contractVersion: Schema.Literal(SESSION_QUERY_CONTRACT_VERSION),
  requestId: Schema.String,
  eventCursor: Schema.optionalKey(sessionHostEventCursorSchema),
  outcome: sessionQueryOutcomeSchema,
})

/** A Waggle send's report; a Waggle send is never `queued`. */
export const waggleSendReportSchema = Schema.Struct({
  outcome: Schema.Literals(['delivered', 'refused', 'cancelled']),
  message: Schema.optionalKey(Schema.String),
  code: Schema.optionalKey(Schema.String),
  /** The Run a `delivered` send started, when the Host reported it. */
  runId: Schema.optionalKey(Schema.String),
})

export const sessionWaggleResponseSchema = Schema.Struct({
  contractVersion: Schema.Literal(SESSION_WAGGLE_CONTRACT_VERSION),
  requestId: Schema.String,
  idempotencyKey: Schema.String,
  replayed: Schema.Boolean,
  report: waggleSendReportSchema,
})

export const sessionWaggleCancellationResponseSchema = Schema.Struct({
  contractVersion: Schema.Literal(SESSION_WAGGLE_CONTRACT_VERSION),
  requestId: Schema.String,
  sessionId: Schema.String,
  cancelled: Schema.Boolean,
})

const contextCompactionResultSchema: Schema.Codec<ContextCompactionResult> = Schema.Struct({
  summary: Schema.String,
  firstKeptEntryId: Schema.String,
  tokensBefore: Schema.Number,
})

export const localCompactionResponseSchema = Schema.Struct({
  requestId: Schema.String,
  sessionId: Schema.String,
  result: contextCompactionResultSchema,
})

export const localCompactionCancellationResponseSchema = Schema.Struct({
  requestId: Schema.String,
  sessionId: Schema.String,
  cancelled: Schema.Boolean,
})

/** A command frame's payload: which contract answered, and its still-undecoded response. */
export const localSessionCommandResponsePayloadSchema = Schema.Struct({
  contract: Schema.String,
  response: unknownField,
})

function commandResult<const Contract extends string, Response extends Schema.Top>(
  contract: Contract,
  response: Response,
) {
  return Schema.Struct({ contract: Schema.Literal(contract), response })
}

/** The Host's answer to a Scheduled tasks command. */
export const localScheduledTasksCommandResultSchema = commandResult(
  'scheduled-tasks-v1',
  scheduledTasksResponseSchema,
)

/** The Host's answer to a Parallel Waggle operation. */
export const localParallelWaggleCommandResultSchema = commandResult(
  'parallel-waggle-v1',
  parallelWaggleOperationResponseSchema,
)

/** Every contract's result: which contract answered, and its decoded response. */
export const localSessionCommandResultSchema = Schema.Union([
  commandResult('desktop-service-v1', desktopServiceResponseSchema),
  commandResult('local-attachments-v1', localAttachmentsResponseSchema),
  commandResult('local-ui-v1', localUiResponseSchema),
  commandResult('local-access-v1', localSessionProfileManagementResponseSchema),
  commandResult('session-control-v2', sessionControlMutationResponseSchema),
  commandResult('session-lifecycle-v2', sessionLifecycleResponseSchema),
  commandResult('session-query-v2', sessionQueryResponseSchema),
  commandResult('host-ui-v1', hostUiV1ResultSchema),
  commandResult('local-update-v1', localUpdateResponseSchema),
  commandResult('local-host-v1', localHostResponseSchema),
  commandResult('local-compaction-v1', localCompactionResponseSchema),
  commandResult('local-compaction-cancel-v1', localCompactionCancellationResponseSchema),
  commandResult('session-waggle-v1', sessionWaggleResponseSchema),
  commandResult('session-waggle-cancel-v1', sessionWaggleCancellationResponseSchema),
  localScheduledTasksCommandResultSchema,
  localParallelWaggleCommandResultSchema,
])
