import { Schema, SchemaCheck } from '@shared/schema'
import {
  preparationDefinitionSchema,
  preparationProfileSchema,
  preparationReviewSchema,
} from './action-definitions'

export const preparationExecutionSchema = Schema.Struct({
  status: Schema.Literals(['idle', 'running', 'succeeded', 'failed', 'skipped', 'review-required']),
  attemptId: Schema.NullOr(Schema.String),
  startedAt: Schema.NullOr(Schema.Number),
  finishedAt: Schema.NullOr(Schema.Number),
  exitCode: Schema.NullOr(Schema.Number),
  error: Schema.NullOr(Schema.String),
  output: Schema.String,
  truncated: Schema.Boolean,
})
export const workspacePreparationSnapshotSchema = Schema.Struct({
  profile: preparationProfileSchema,
  capturedAt: Schema.Number,
  definitions: Schema.Array(
    Schema.Struct({
      definition: preparationDefinitionSchema,
      source: Schema.Literals(['local', 'project', 'override']),
      review: Schema.Literals(['enabled', 'disabled', 'required']),
      previous: Schema.optionalKey(preparationReviewSchema),
    }),
  ),
})
export const storedWorkspacePreparationSchema = Schema.Struct({
  workspaceId: Schema.String,
  revision: Schema.Number.pipe(
    Schema.check(SchemaCheck.int()),
    Schema.check(SchemaCheck.greaterThan(0)),
  ),
  snapshot: workspacePreparationSnapshotSchema,
  setup: preparationExecutionSchema,
  cleanup: preparationExecutionSchema,
  environment: Schema.Record(Schema.String, Schema.NullOr(Schema.String)),
  workspaceIdentity: Schema.optionalKey(
    Schema.Struct({ device: Schema.String, inode: Schema.String, birthtime: Schema.String }),
  ),
  awaitingWorktreeBirth: Schema.optionalKey(Schema.Boolean),
  awaitingWorktreeBirthSince: Schema.optionalKey(
    Schema.Number.pipe(Schema.check(SchemaCheck.int()), Schema.check(SchemaCheck.nonNegative())),
  ),
  runBirthSetupOwed: Schema.optionalKey(Schema.Literal(true)),
})
