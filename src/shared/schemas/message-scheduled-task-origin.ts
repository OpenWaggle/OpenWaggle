import { Schema, SchemaCheck } from '@shared/schema'
import { SCHEDULED_TASK_KINDS } from '@shared/types/scheduled-task'

/** `MessageScheduledTaskOrigin`: the Scheduled task whose run delivered a user message. */
export const messageScheduledTaskOriginSchema = Schema.Struct({
  taskId: Schema.String.pipe(Schema.check(SchemaCheck.minLength(1))),
  name: Schema.String.pipe(Schema.check(SchemaCheck.minLength(1))),
  kind: Schema.optionalKey(Schema.Literals(SCHEDULED_TASK_KINDS)),
})
