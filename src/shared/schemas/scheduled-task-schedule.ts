/**
 * When a Scheduled task fires and where it delivers (CONTEXT.md: Task schedule). Each schema is
 * the one source of its type in `@shared/types/scheduled-task`.
 */
import { Schema, SchemaCheck } from '@shared/schema'
import {
  ISO_WEEKDAYS,
  SCHEDULED_TASK_MAX_INTERVAL_MINUTES,
  SCHEDULED_TASK_NOTIFICATION_POLICIES,
  SCHEDULED_TASK_RRULE_MAX_LENGTH,
} from '@shared/types/scheduled-task'
import { THINKING_LEVELS } from '@shared/types/settings'
import { sessionInputIdSchema, sessionInputPathSchema } from './session-input'

const MODEL_ID_MAX_LENGTH = 256
const AGENT_DEFINITION_NAME_MAX_LENGTH = 128
const DAYS_PER_WEEK = 7

export const taskScheduleSchema = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal('interval'),
    everyMinutes: Schema.Number.pipe(
      Schema.check(SchemaCheck.int()),
      Schema.check(SchemaCheck.between(1, SCHEDULED_TASK_MAX_INTERVAL_MINUTES)),
    ),
  }),
  Schema.Struct({
    kind: Schema.Literal('daily'),
    /** Local wall-clock time `HH:MM` in the task's time zone. */
    at: Schema.String.pipe(Schema.check(SchemaCheck.pattern(/^([01]\d|2[0-3]):[0-5]\d$/))),
    /** Omitted means every day. */
    weekdays: Schema.optionalKey(
      Schema.Array(Schema.Literals(ISO_WEEKDAYS)).pipe(
        Schema.check(SchemaCheck.minItems(1)),
        Schema.check(SchemaCheck.maxItems(DAYS_PER_WEEK)),
      ),
    ),
  }),
  Schema.Struct({
    kind: Schema.Literal('rrule'),
    /** An RFC 5545 recurrence rule without DTSTART, UNTIL or COUNT, read in the task's zone. */
    rule: Schema.String.pipe(
      Schema.check(SchemaCheck.minLength(1)),
      Schema.check(SchemaCheck.maxLength(SCHEDULED_TASK_RRULE_MAX_LENGTH)),
    ),
  }),
])

/** A model and thinking level for this task's Runs only; omitted uses the Session's or project's. */
const modelChoiceFields = {
  modelId: Schema.optionalKey(
    Schema.String.pipe(
      Schema.check(SchemaCheck.minLength(1)),
      Schema.check(SchemaCheck.maxLength(MODEL_ID_MAX_LENGTH)),
    ),
  ),
  thinkingLevel: Schema.optionalKey(Schema.Literals(THINKING_LEVELS)),
}

export const launchScheduleWorkspaceSchema = Schema.Literals(['new-worktree', 'local'])

/** What every Launch schedule may set for the Sessions it starts. */
const launchFields = {
  ...modelChoiceFields,
  agentDefinitionName: Schema.optionalKey(
    Schema.String.pipe(
      Schema.check(SchemaCheck.minLength(1)),
      Schema.check(SchemaCheck.maxLength(AGENT_DEFINITION_NAME_MAX_LENGTH)),
    ),
  ),
  /** Archive a launched Session once it finished, nothing needs attention, and no one touched it. */
  archiveFinishedSessions: Schema.Boolean,
}

export const scheduledTaskTargetSchema = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal('heartbeat'),
    sessionId: sessionInputIdSchema,
    ...modelChoiceFields,
  }),
  Schema.Struct({
    kind: Schema.Literal('launch'),
    projectPath: sessionInputPathSchema.pipe(Schema.check(SchemaCheck.minLength(1))),
    workspace: launchScheduleWorkspaceSchema,
    ...launchFields,
  }),
  /**
   * A Launch schedule with no project starts a new Chat at each run, in a Chat folder of its own,
   * so it has no Workspace placement and uses only app-wide settings (ADR 0076).
   */
  Schema.Struct({
    kind: Schema.Literal('launch'),
    projectPath: Schema.Null,
    ...launchFields,
  }),
])

/** Whom a Scheduled task notifies: every run, or only failures and attention. */
export const notificationPolicySchema = Schema.Literals(SCHEDULED_TASK_NOTIFICATION_POLICIES)
