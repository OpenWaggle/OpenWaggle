import { Schema, SchemaCheck } from '@shared/schema'
import { ACTION_DEFINITION_LIMITS } from '@shared/types/action-definitions'
import type { ActionManagementRequest } from '@shared/types/action-management'
import { actionCatalogEditSchema, actionDefinitionIdSchema } from './action-definitions'

const expectedRevision = Schema.Number.pipe(
  Schema.check(SchemaCheck.int()),
  Schema.check(SchemaCheck.nonNegative()),
  Schema.check(SchemaCheck.finite()),
)
const REVISION_LENGTH = 256
const EXECUTION_KEY_LENGTH = 64 * 1024
const identifier = Schema.String.pipe(
  Schema.check(SchemaCheck.minLength(1)),
  Schema.check(SchemaCheck.maxLength(ACTION_DEFINITION_LIMITS.ID_LENGTH)),
)
export const actionManagementRequestSchema: Schema.Codec<ActionManagementRequest> = Schema.Struct({
  scope: Schema.Struct({
    projectPath: Schema.String.pipe(
      Schema.check(SchemaCheck.minLength(1)),
      Schema.check(SchemaCheck.maxLength(ACTION_DEFINITION_LIMITS.PATH_LENGTH)),
    ),
    sessionId: Schema.optionalKey(identifier),
    workspaceId: Schema.optionalKey(identifier),
  }).pipe(Schema.check(Schema.makeFilter((scope) => !scope.sessionId || !scope.workspaceId))),
  operation: Schema.Union([
    Schema.Struct({ type: Schema.Literal('stop-setup'), attemptId: identifier }),
    Schema.Struct({ type: Schema.Literal('preparation') }),
    Schema.Struct({
      type: Schema.Literal('select-preparation'),
      profileId: actionDefinitionIdSchema,
      expectedRevision,
    }),
    Schema.Struct({ type: Schema.Literal('adopt-preparation'), expectedRevision }),
    Schema.Struct({
      type: Schema.Literal('review-snapshot'),
      definitionId: actionDefinitionIdSchema,
      enabled: Schema.Boolean,
      expectedRevision,
    }),
    Schema.Struct({
      type: Schema.Literal('run-preparation'),
      phase: Schema.Literals(['setup', 'cleanup']),
      expectedRevision,
    }),
    Schema.Struct({
      type: Schema.Literal('skip-preparation'),
      phase: Schema.Literals(['setup', 'cleanup']),
      expectedRevision,
    }),
    Schema.Struct({ type: Schema.Literal('retained-preparation') }),
    Schema.Struct({ type: Schema.Literal('catalog') }),
    Schema.Struct({ type: Schema.Literal('discover') }),
    Schema.Struct({
      type: Schema.Literal('edit'),
      revision: Schema.String.pipe(Schema.check(SchemaCheck.maxLength(REVISION_LENGTH))),
      edit: actionCatalogEditSchema,
    }),
    Schema.Struct({ type: Schema.Literal('runs') }),
    Schema.Struct({
      type: Schema.Literal('start'),
      actionId: actionDefinitionIdSchema,
      requestId: identifier,
      expectedExecutionKey: Schema.optionalKey(
        Schema.String.pipe(
          Schema.check(SchemaCheck.minLength(1)),
          Schema.check(SchemaCheck.maxLength(EXECUTION_KEY_LENGTH)),
        ),
      ),
      restartRunId: Schema.optionalKey(identifier),
    }),
    Schema.Struct({
      type: Schema.Literal('output'),
      runId: identifier,
      afterOffset: Schema.Number.pipe(
        Schema.check(SchemaCheck.int()),
        Schema.check(SchemaCheck.nonNegative()),
        Schema.check(SchemaCheck.finite()),
      ),
    }),
    Schema.Struct({ type: Schema.Literal('stop'), runId: identifier }),
    Schema.Struct({ type: Schema.Literal('worktree-usage') }),
    Schema.Struct({
      type: Schema.Literal('worktree-removal-preview'),
      path: Schema.String.pipe(
        Schema.check(SchemaCheck.minLength(1)),
        Schema.check(SchemaCheck.maxLength(ACTION_DEFINITION_LIMITS.PATH_LENGTH)),
      ),
    }),
  ]),
})
