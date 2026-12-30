import { Schema, SchemaCheck } from '@shared/schema'

/**
 * Who sent a user message when it did not come from the desktop app's composer (`gui:local-user`).
 * Recorded by the Host from the Run's caller or author intent, never inferred from prompt text.
 */
const MESSAGE_SENDER_KINDS = ['queen', 'worker', 'session', 'cli', 'cli-profile', 'mcp'] as const

export const messageSenderOriginSchema = Schema.Struct({
  kind: Schema.Literals(MESSAGE_SENDER_KINDS),
  label: Schema.optionalKey(Schema.String.pipe(Schema.check(SchemaCheck.minLength(1)))),
  sessionId: Schema.optionalKey(Schema.String.pipe(Schema.check(SchemaCheck.minLength(1)))),
})
