import { Schema, SchemaCheck } from '@shared/schema'
import { sessionExportBranchSelectionIsValid } from '@shared/session-export-selection'
import { SESSION_EXPORT_SCHEMA_VERSION } from '@shared/types/session-export'
import {
  SESSION_EXPORT_FORMATS,
  SESSION_EXPORT_OPERATION_QUERY_LIMIT,
  SESSION_EXPORT_OPERATION_STATUSES,
  SESSION_EXPORT_RESOURCE_LIMIT,
} from '@shared/types/session-export-operation'
import {
  SESSION_QUERY_MAX_CURSOR_LENGTH,
  SESSION_QUERY_MAX_PATH_LENGTH,
} from '@shared/types/session-query'
import { SESSION_QUERY_MAX_WAIT_MS } from '@shared/types/session-wait'
import { sessionHostEventCursorSchema } from './session-host-event-cursor'
import { sessionInputIdSchema } from './session-input'

const boundedPath = Schema.String.pipe(
  Schema.check(SchemaCheck.maxLength(SESSION_QUERY_MAX_PATH_LENGTH)),
)
const boundedCursor = Schema.String.pipe(
  Schema.check(SchemaCheck.maxLength(SESSION_QUERY_MAX_CURSOR_LENGTH)),
)

export const exportResourceInputSchema = Schema.Struct({
  kind: Schema.Literal('workspace-file'),
  path: boundedPath,
})

export const exportResourcesSchema = Schema.Array(exportResourceInputSchema).pipe(
  Schema.check(SchemaCheck.maxItems(SESSION_EXPORT_RESOURCE_LIMIT)),
)

export const sessionExportBranchScopeSchema = Schema.Literals(['active-branch', 'tree'])

export const sessionExportManifestSchema = Schema.Struct({
  schemaVersion: Schema.Literal(SESSION_EXPORT_SCHEMA_VERSION),
  sessionId: sessionInputIdSchema,
  title: Schema.String,
  branchScope: sessionExportBranchScopeSchema,
  activeBranchId: Schema.NullOr(Schema.String),
  selectedBranchId: Schema.NullOr(Schema.String),
  snapshot: Schema.Struct({
    nodeHighWaterMark: Schema.Number.pipe(
      Schema.check(SchemaCheck.int()),
      Schema.check(SchemaCheck.nonNegative()),
    ),
    stateRevision: Schema.Number.pipe(
      Schema.check(SchemaCheck.int()),
      Schema.check(SchemaCheck.nonNegative()),
    ),
    queueRevision: Schema.Number.pipe(
      Schema.check(SchemaCheck.int()),
      Schema.check(SchemaCheck.nonNegative()),
    ),
    capturedAt: Schema.Number.pipe(
      Schema.check(SchemaCheck.int()),
      Schema.check(SchemaCheck.nonNegative()),
    ),
    /**
     * Monotonic guard against node mutation or deletion during paginated foreground exports.
     * Optional so schema-v1 artifacts written before node-mutation pinning remain readable.
     */
    nodeMutationRevision: Schema.optionalKey(
      Schema.Number.pipe(Schema.check(SchemaCheck.int()), Schema.check(SchemaCheck.nonNegative())),
    ),
    /**
     * Present for active-branch exports created by snapshot-aware clients. Optional so schema-v1
     * artifacts written before branch-head pinning remain readable.
     */
    selectedHeadNodeId: Schema.optionalKey(Schema.String),
  }),
  activeRunId: Schema.NullOr(Schema.String),
  activeTurnIncomplete: Schema.Boolean,
  queue: Schema.Struct({
    state: Schema.Literals(['running', 'paused']),
    pendingCount: Schema.Number.pipe(
      Schema.check(SchemaCheck.int()),
      Schema.check(SchemaCheck.nonNegative()),
    ),
    bodyScope: Schema.Literals(['included', 'omitted-by-choice']),
    omittedBodyCount: Schema.Number.pipe(
      Schema.check(SchemaCheck.int()),
      Schema.check(SchemaCheck.nonNegative()),
    ),
    items: Schema.Array(
      Schema.Struct({
        followUpId: Schema.String,
        position: Schema.Number.pipe(
          Schema.check(SchemaCheck.int()),
          Schema.check(SchemaCheck.nonNegative()),
        ),
        createdAt: Schema.Number.pipe(
          Schema.check(SchemaCheck.int()),
          Schema.check(SchemaCheck.nonNegative()),
        ),
        deliveryState: Schema.Literals(['pending', 'needs_attention']),
        attentionReason: Schema.optionalKey(
          Schema.Literals(['profile_revoked', 'authority_changed']),
        ),
        intent: Schema.optionalKey(Schema.Unknown),
      }),
    ),
  }),
})

export const exportCreateCommandSchema = Schema.Struct({
  operation: Schema.Literal('export-create'),
  sessionId: sessionInputIdSchema,
  format: Schema.Literals(SESSION_EXPORT_FORMATS),
  destinationPath: boundedPath,
  /** Canonical root injected by a scoped adapter; never populated from user-facing CLI flags. */
  destinationRoot: Schema.optionalKey(boundedPath),
  overwriteExisting: Schema.optionalKey(Schema.Boolean),
  branchScope: Schema.optionalKey(sessionExportBranchScopeSchema),
  branchId: Schema.optionalKey(sessionInputIdSchema),
  includeQueueBodies: Schema.optionalKey(Schema.Boolean),
  resources: Schema.optionalKey(exportResourcesSchema),
}).pipe(
  Schema.check(
    Schema.makeFilter(
      (command) =>
        sessionExportBranchSelectionIsValid(command.branchScope, command.branchId) ||
        'A Session branch can be selected only for an active-branch export.',
    ),
  ),
)

export const exportCancelCommandSchema = Schema.Struct({
  operation: Schema.Literal('export-cancel'),
  sessionId: sessionInputIdSchema,
  exportOperationId: sessionInputIdSchema,
})

export const exportOperationStatusSchema = Schema.Literals(SESSION_EXPORT_OPERATION_STATUSES)

export const exportOperationErrorSchema = Schema.Struct({
  code: Schema.String,
  message: Schema.String,
})

export const exportCreateOutcomeSchema = Schema.Struct({
  operation: Schema.Literal('export-create'),
  effect: Schema.Literal('export-accepted'),
  sessionId: sessionInputIdSchema,
  exportOperationId: Schema.String,
  status: exportOperationStatusSchema,
})

export const exportCancelOutcomeSchema = Schema.Struct({
  operation: Schema.Literal('export-cancel'),
  effect: Schema.Literal('export-cancellation-requested'),
  sessionId: sessionInputIdSchema,
  exportOperationId: sessionInputIdSchema,
  status: exportOperationStatusSchema,
})

export const exportListQuerySchema = Schema.Struct({
  operation: Schema.Literal('exports-list'),
  sessionId: sessionInputIdSchema,
  limit: Schema.Number.pipe(
    Schema.check(SchemaCheck.int()),
    Schema.check(SchemaCheck.between(1, SESSION_EXPORT_OPERATION_QUERY_LIMIT)),
  ),
  cursor: Schema.optionalKey(boundedCursor),
  statuses: Schema.optionalKey(
    Schema.Array(exportOperationStatusSchema).pipe(
      Schema.check(SchemaCheck.minItems(1)),
      Schema.check(SchemaCheck.maxItems(SESSION_EXPORT_OPERATION_STATUSES.length)),
    ),
  ),
  includeQueueBodies: Schema.optionalKey(Schema.Boolean),
})

export const exportReadQuerySchema = Schema.Struct({
  operation: Schema.Literal('exports-read'),
  sessionId: sessionInputIdSchema,
  exportOperationId: sessionInputIdSchema,
  includeQueueBodies: Schema.optionalKey(Schema.Boolean),
})

export const exportWaitQuerySchema = Schema.Struct({
  operation: Schema.Literal('exports-wait'),
  sessionId: sessionInputIdSchema,
  exportOperationId: sessionInputIdSchema,
  timeoutMs: Schema.Number.pipe(
    Schema.check(SchemaCheck.int()),
    Schema.check(SchemaCheck.between(0, SESSION_QUERY_MAX_WAIT_MS)),
  ),
  after: Schema.optionalKey(sessionHostEventCursorSchema),
  includeQueueBodies: Schema.optionalKey(Schema.Boolean),
})
