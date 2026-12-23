import { decodeUnknownExactOrThrow, Schema, SchemaCheck } from '@shared/schema'
import { sessionExportBranchSelectionIsValid } from '@shared/session-export-selection'
import { DELEGATION_STATES } from '@shared/types/session-collaboration'
import {
  DELEGATION_CONFLICT_KINDS,
  DELEGATION_CONFLICT_STATUSES,
} from '@shared/types/session-delegation-query'
import {
  SESSION_QUERY_CONTRACT_VERSION,
  SESSION_QUERY_DELEGATION_READ_LIMIT,
  SESSION_QUERY_DISCOVERY_LIMIT,
  SESSION_QUERY_MAX_CURSOR_LENGTH,
  SESSION_QUERY_MAX_PATH_LENGTH,
  SESSION_QUERY_MAX_SEARCH_LENGTH,
  SESSION_QUERY_MAX_WAIT_MS,
  SESSION_QUERY_PROJECT_PATH_FILTER_LIMIT,
  SESSION_QUERY_TRANSCRIPT_LIMIT,
  SESSION_QUERY_WAIT_TARGET_LIMIT,
} from '@shared/types/session-query'
import {
  exportListQuerySchema,
  exportReadQuerySchema,
  exportWaitQuerySchema,
  sessionExportBranchScopeSchema,
  sessionExportManifestSchema,
} from './session-export-operation'
import { sessionHostEventCursorSchema } from './session-host-event-cursor'
import { sessionInputIdSchema, sessionInputJsonWithinLimit } from './session-input'
import { namesItsProject } from './session-worktree-control'

const discoveryLimit = Schema.Number.pipe(
  Schema.check(SchemaCheck.int()),
  Schema.check(SchemaCheck.between(1, SESSION_QUERY_DISCOVERY_LIMIT)),
)
const transcriptLimit = Schema.Number.pipe(
  Schema.check(SchemaCheck.int()),
  Schema.check(SchemaCheck.between(1, SESSION_QUERY_TRANSCRIPT_LIMIT)),
)
const searchText = Schema.String.pipe(
  Schema.check(SchemaCheck.maxLength(SESSION_QUERY_MAX_SEARCH_LENGTH)),
)
const cursor = Schema.String.pipe(
  Schema.check(SchemaCheck.maxLength(SESSION_QUERY_MAX_CURSOR_LENGTH)),
)
const pathValue = Schema.String.pipe(
  Schema.check(SchemaCheck.maxLength(SESSION_QUERY_MAX_PATH_LENGTH)),
)
const delegationStateSchema = Schema.Literals(DELEGATION_STATES)
const nonNegativeIntegerSchema = Schema.Number.pipe(
  Schema.check(SchemaCheck.int()),
  Schema.check(SchemaCheck.nonNegative()),
)

export const sessionExportQuerySchema = Schema.Struct({
  operation: Schema.Literal('export'),
  sessionId: sessionInputIdSchema,
  limit: transcriptLimit,
  branchScope: Schema.optionalKey(sessionExportBranchScopeSchema),
  branchId: Schema.optionalKey(sessionInputIdSchema),
  includeQueueBodies: Schema.optionalKey(Schema.Boolean),
  afterCreatedOrder: Schema.optionalKey(nonNegativeIntegerSchema),
  throughCreatedOrder: Schema.optionalKey(nonNegativeIntegerSchema),
  snapshotStateRevision: Schema.optionalKey(nonNegativeIntegerSchema),
  snapshotHeadNodeId: Schema.optionalKey(sessionInputIdSchema),
  capturedAt: Schema.optionalKey(nonNegativeIntegerSchema),
  /** Exact immutable manifest returned by the first page. Required for stable continuation pages. */
  snapshotManifest: Schema.optionalKey(
    sessionExportManifestSchema.pipe(Schema.check(Schema.makeFilter(sessionInputJsonWithinLimit))),
  ),
}).pipe(
  Schema.check(
    Schema.makeFilter(
      (query) =>
        sessionExportBranchSelectionIsValid(query.branchScope, query.branchId) ||
        'A Session branch can be selected only for an active-branch export.',
    ),
  ),
)

export const sessionListQuerySchema = Schema.Struct({
  operation: Schema.Literal('list'),
  limit: discoveryLimit,
  cursor: Schema.optionalKey(cursor),
  archived: Schema.optionalKey(Schema.Boolean),
  interrupted: Schema.optionalKey(Schema.Boolean),
  unreadTerminalStatus: Schema.optionalKey(Schema.Literals(['completed', 'failed'])),
  projectPath: Schema.optionalKey(pathValue),
  projectPaths: Schema.optionalKey(
    Schema.Array(pathValue).pipe(
      Schema.check(SchemaCheck.minItems(1)),
      Schema.check(SchemaCheck.maxItems(SESSION_QUERY_PROJECT_PATH_FILTER_LIMIT)),
    ),
  ),
  /** A catalog query's current project: the Sessions of the project this path belongs to. */
  workingPath: Schema.optionalKey(pathValue),
  /** Only the direct Workers of this Session. */
  parentSessionId: Schema.optionalKey(sessionInputIdSchema),
  searchText: Schema.optionalKey(searchText),
})

export const sessionSearchQuerySchema = Schema.Struct({
  operation: Schema.Literal('search'),
  query: searchText,
  limit: discoveryLimit,
  cursor: Schema.optionalKey(cursor),
  projectPath: Schema.optionalKey(pathValue),
  workingPath: Schema.optionalKey(pathValue),
  /**
   * Only Chats (ADR 0076) and their Workers: Sessions with no project that work in a Chat folder.
   * A Chat's `hive search` sends it by default (#622 decision 1). Revision 37; a revision-36 Host
   * decodes the query exactly and would reject it.
   */
  chats: Schema.optionalKey(Schema.Literal(true)),
  includeArchived: Schema.optionalKey(Schema.Boolean),
  searchScope: Schema.optionalKey(Schema.Literals(['discovery', 'full-transcript'])),
  mode: Schema.optionalKey(Schema.Literals(['hybrid', 'lexical', 'semantic'])),
  requireFresh: Schema.optionalKey(Schema.Boolean),
  waitTimeoutMs: Schema.optionalKey(
    Schema.Number.pipe(
      Schema.check(SchemaCheck.int()),
      Schema.check(SchemaCheck.between(0, SESSION_QUERY_MAX_WAIT_MS)),
    ),
  ),
})

export const sessionTurnsQuerySchema = Schema.Struct({
  operation: Schema.Literal('turns'),
  sessionId: sessionInputIdSchema,
  limit: discoveryLimit,
  cursor: Schema.optionalKey(cursor),
})

export const sessionItemsQuerySchema = Schema.Struct({
  operation: Schema.Literal('items'),
  sessionId: sessionInputIdSchema,
  limit: transcriptLimit,
  runId: Schema.optionalKey(sessionInputIdSchema),
  branchScope: Schema.optionalKey(sessionExportBranchScopeSchema),
  branchId: Schema.optionalKey(sessionInputIdSchema),
  afterCreatedOrder: Schema.optionalKey(nonNegativeIntegerSchema),
  throughCreatedOrder: Schema.optionalKey(nonNegativeIntegerSchema),
  snapshotHeadNodeId: Schema.optionalKey(sessionInputIdSchema),
})

export const sessionQueueListQuerySchema = Schema.Struct({
  operation: Schema.Literal('queue-list'),
  sessionId: sessionInputIdSchema,
  includeBodies: Schema.optionalKey(Schema.Boolean),
})

export const delegationsListQuerySchema = Schema.Struct({
  operation: Schema.Literal('delegations-list'),
  limit: discoveryLimit,
  cursor: Schema.optionalKey(cursor),
  projectPath: Schema.optionalKey(pathValue),
  workingPath: Schema.optionalKey(pathValue),
  parentSessionId: Schema.optionalKey(sessionInputIdSchema),
  workerSessionId: Schema.optionalKey(sessionInputIdSchema),
  states: Schema.optionalKey(
    Schema.Array(delegationStateSchema).pipe(
      Schema.check(SchemaCheck.maxItems(DELEGATION_STATES.length)),
    ),
  ),
})

export const delegationsReadQuerySchema = Schema.Struct({
  operation: Schema.Literal('delegations-read'),
  delegationId: sessionInputIdSchema,
  limit: Schema.optionalKey(
    Schema.Number.pipe(
      Schema.check(SchemaCheck.int()),
      Schema.check(SchemaCheck.between(1, SESSION_QUERY_DELEGATION_READ_LIMIT)),
    ),
  ),
  cursor: Schema.optionalKey(cursor),
})

export const delegationsConflictsQuerySchema = Schema.Struct({
  operation: Schema.Literal('delegations-conflicts'),
  limit: discoveryLimit,
  cursor: Schema.optionalKey(cursor),
  projectPath: Schema.optionalKey(pathValue),
  workingPath: Schema.optionalKey(pathValue),
  parentSessionId: Schema.optionalKey(sessionInputIdSchema),
  workerSessionId: Schema.optionalKey(sessionInputIdSchema),
  delegationId: Schema.optionalKey(sessionInputIdSchema),
  kinds: Schema.optionalKey(
    Schema.Array(Schema.Literals(DELEGATION_CONFLICT_KINDS)).pipe(
      Schema.check(SchemaCheck.maxItems(DELEGATION_CONFLICT_KINDS.length)),
    ),
  ),
  statuses: Schema.optionalKey(
    Schema.Array(Schema.Literals(DELEGATION_CONFLICT_STATUSES)).pipe(
      Schema.check(SchemaCheck.maxItems(DELEGATION_CONFLICT_STATUSES.length)),
    ),
  ),
})

/**
 * One project's worktrees from the Settings > Worktrees inventory (revision 40). Without
 * `projectPath`, the project `workingPath` stands for: the caller's current project.
 */
export const worktreesListQuerySchema = Schema.Struct({
  operation: Schema.Literal('worktrees-list'),
  projectPath: Schema.optionalKey(pathValue),
  workingPath: Schema.optionalKey(pathValue),
}).pipe(Schema.check(Schema.makeFilter(namesItsProject)))

export const sessionWaitTargetSchema = Schema.Union([
  Schema.Struct({ sessionId: sessionInputIdSchema, condition: Schema.Literal('idle') }),
  Schema.Struct({
    sessionId: sessionInputIdSchema,
    condition: Schema.Literal('queue-empty'),
  }),
  Schema.Struct({
    sessionId: sessionInputIdSchema,
    condition: Schema.Literal('state-revision-after'),
    afterStateRevision: Schema.Number.pipe(
      Schema.check(SchemaCheck.int()),
      Schema.check(SchemaCheck.nonNegative()),
    ),
  }),
  Schema.Struct({
    sessionId: sessionInputIdSchema,
    condition: Schema.Literal('report-delivered'),
    reportId: sessionInputIdSchema,
  }),
  Schema.Struct({
    sessionId: sessionInputIdSchema,
    condition: Schema.Literal('correlated-reply'),
    correlationId: sessionInputIdSchema,
  }),
])

export const sessionWaitQuerySchema = Schema.Struct({
  operation: Schema.Literal('wait'),
  targets: Schema.Array(sessionWaitTargetSchema).pipe(
    Schema.check(SchemaCheck.minItems(1)),
    Schema.check(SchemaCheck.maxItems(SESSION_QUERY_WAIT_TARGET_LIMIT)),
  ),
  timeoutMs: Schema.Number.pipe(
    Schema.check(SchemaCheck.int()),
    Schema.check(SchemaCheck.between(0, SESSION_QUERY_MAX_WAIT_MS)),
  ),
  after: Schema.optionalKey(sessionHostEventCursorSchema),
})

export const sessionQuerySchema = Schema.Union([
  sessionListQuerySchema,
  sessionSearchQuerySchema,
  Schema.Struct({ operation: Schema.Literal('read'), sessionId: sessionInputIdSchema }),
  sessionTurnsQuerySchema,
  sessionItemsQuerySchema,
  Schema.Struct({ operation: Schema.Literal('status'), sessionId: sessionInputIdSchema }),
  Schema.Struct({ operation: Schema.Literal('requests-list'), sessionId: sessionInputIdSchema }),
  sessionExportQuerySchema,
  exportListQuerySchema,
  exportReadQuerySchema,
  exportWaitQuerySchema,
  sessionQueueListQuerySchema,
  delegationsListQuerySchema,
  delegationsReadQuerySchema,
  delegationsConflictsQuerySchema,
  worktreesListQuerySchema,
  sessionWaitQuerySchema,
])

export const sessionQueryRequestSchema = Schema.Struct({
  contractVersion: Schema.Literal(SESSION_QUERY_CONTRACT_VERSION),
  requestId: sessionInputIdSchema,
  query: sessionQuerySchema,
})

export function decodeSessionQueryRequest(value: unknown) {
  return decodeUnknownExactOrThrow(sessionQueryRequestSchema, value)
}
