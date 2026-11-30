/**
 * What a caller asks of Scheduled tasks (ADR 0057, ADR 0058). Each schema is the one source of
 * its type in `@shared/types/scheduled-task`; the Session Host decodes the request with it.
 */
import { decodeUnknownExactOrThrow, Schema, SchemaCheck } from '@shared/schema'
import {
  SCHEDULED_TASK_MAX_RUNS_LIMIT,
  SCHEDULED_TASK_NAME_MAX_LENGTH,
  SCHEDULED_TASK_PROMPT_MAX_LENGTH,
  SCHEDULED_TASK_RUN_PAGE_LIMIT,
  SCHEDULED_TASK_TIME_ZONE_MAX_LENGTH,
  SCHEDULED_TASKS_CONTRACT_VERSION,
} from '@shared/types/scheduled-task'
import {
  heartbeatOutcomeNoteSchema,
  heartbeatRunOutcomeSchema,
  heartbeatSettingsInputSchema,
  heartbeatWakeCheckCommandSchema,
} from './scheduled-task-heartbeat'
import { scheduledTasksResponseSchema } from './scheduled-task-records'
import {
  notificationPolicySchema,
  scheduledTaskTargetSchema,
  taskScheduleSchema,
} from './scheduled-task-schedule'
import { sessionInputIdSchema, sessionInputPathSchema } from './session-input'

const timestampSchema = Schema.Number.pipe(
  Schema.check(SchemaCheck.int()),
  Schema.check(SchemaCheck.nonNegative()),
)

const taskNameSchema = Schema.String.pipe(
  Schema.check(
    Schema.makeFilter((value) => value.trim().length > 0 || 'A Scheduled task needs a name.'),
  ),
  Schema.check(SchemaCheck.maxLength(SCHEDULED_TASK_NAME_MAX_LENGTH)),
)

const taskPromptSchema = Schema.String.pipe(
  Schema.check(
    Schema.makeFilter((value) => value.trim().length > 0 || 'A Scheduled task needs a prompt.'),
  ),
  Schema.check(SchemaCheck.maxLength(SCHEDULED_TASK_PROMPT_MAX_LENGTH)),
)

const timeZoneSchema = Schema.String.pipe(
  Schema.check(SchemaCheck.minLength(1)),
  Schema.check(SchemaCheck.maxLength(SCHEDULED_TASK_TIME_ZONE_MAX_LENGTH)),
)

const endsAtSchema = Schema.NullOr(timestampSchema)
const maxRunsSchema = Schema.NullOr(
  Schema.Number.pipe(
    Schema.check(SchemaCheck.int()),
    Schema.check(SchemaCheck.between(1, SCHEDULED_TASK_MAX_RUNS_LIMIT)),
  ),
)

/** What a caller sets when creating a Scheduled task. */
export const scheduledTaskInputSchema = Schema.Struct({
  name: taskNameSchema,
  prompt: taskPromptSchema,
  enabled: Schema.Boolean,
  schedule: taskScheduleSchema,
  /** Omitted: the machine's time zone. */
  timeZone: Schema.optionalKey(timeZoneSchema),
  endsAt: Schema.optionalKey(endsAtSchema),
  maxRuns: Schema.optionalKey(maxRunsSchema),
  target: scheduledTaskTargetSchema,
  /** Omitted: failures only for a Heartbeat, every run for a Launch schedule. */
  notificationPolicy: Schema.optionalKey(notificationPolicySchema),
  /** A Heartbeat needs `stopWhen`, `indefinite`, `endsAt` or `maxRuns` (#388). */
  heartbeat: Schema.optionalKey(heartbeatSettingsInputSchema),
})

/** A partial update; the kind and Heartbeat target Session cannot change. */
export const scheduledTaskPatchSchema = Schema.Struct({
  name: Schema.optionalKey(taskNameSchema),
  prompt: Schema.optionalKey(taskPromptSchema),
  enabled: Schema.optionalKey(Schema.Boolean),
  schedule: Schema.optionalKey(taskScheduleSchema),
  timeZone: Schema.optionalKey(timeZoneSchema),
  endsAt: Schema.optionalKey(endsAtSchema),
  maxRuns: Schema.optionalKey(maxRunsSchema),
  target: Schema.optionalKey(scheduledTaskTargetSchema),
  notificationPolicy: Schema.optionalKey(notificationPolicySchema),
  heartbeat: Schema.optionalKey(heartbeatSettingsInputSchema),
})

export const scheduledTasksCommandSchema = Schema.Union([
  Schema.Struct({
    operation: Schema.Literal('list'),
    projectPath: Schema.optionalKey(sessionInputPathSchema),
    sessionId: Schema.optionalKey(sessionInputIdSchema),
  }),
  Schema.Struct({ operation: Schema.Literal('read'), taskId: sessionInputIdSchema }),
  Schema.Struct({
    operation: Schema.Literal('runs'),
    taskId: sessionInputIdSchema,
    limit: Schema.optionalKey(
      Schema.Number.pipe(
        Schema.check(SchemaCheck.int()),
        Schema.check(SchemaCheck.between(1, SCHEDULED_TASK_RUN_PAGE_LIMIT)),
      ),
    ),
    /** Runs fired before this time. */
    before: Schema.optionalKey(timestampSchema),
  }),
  Schema.Struct({ operation: Schema.Literal('create'), input: scheduledTaskInputSchema }),
  Schema.Struct({
    operation: Schema.Literal('update'),
    taskId: sessionInputIdSchema,
    patch: scheduledTaskPatchSchema,
  }),
  Schema.Struct({ operation: Schema.Literal('delete'), taskId: sessionInputIdSchema }),
  Schema.Struct({ operation: Schema.Literal('run-now'), taskId: sessionInputIdSchema }),
  Schema.Struct({
    operation: Schema.Literal('approve-wake-check'),
    taskId: sessionInputIdSchema,
    command: heartbeatWakeCheckCommandSchema,
  }),
  Schema.Struct({
    operation: Schema.Literal('report-outcome'),
    runId: sessionInputIdSchema,
    outcome: heartbeatRunOutcomeSchema,
    note: Schema.optionalKey(heartbeatOutcomeNoteSchema),
  }),
])

export const scheduledTasksRequestSchema = Schema.Struct({
  contractVersion: Schema.Literal(SCHEDULED_TASKS_CONTRACT_VERSION),
  requestId: sessionInputIdSchema,
  idempotencyKey: Schema.optionalKey(sessionInputIdSchema),
  command: scheduledTasksCommandSchema,
})

export function decodeScheduledTasksRequest(value: unknown) {
  return decodeUnknownExactOrThrow(scheduledTasksRequestSchema, value)
}

export function decodeScheduledTasksResponse(value: unknown) {
  return decodeUnknownExactOrThrow(scheduledTasksResponseSchema, value)
}

export function decodeTaskSchedule(value: unknown) {
  return decodeUnknownExactOrThrow(taskScheduleSchema, value)
}

export function decodeScheduledTaskTarget(value: unknown) {
  return decodeUnknownExactOrThrow(scheduledTaskTargetSchema, value)
}
