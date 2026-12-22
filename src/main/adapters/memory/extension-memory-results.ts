/**
 * What an extension's Memory provider may answer with (ADR 0097), as schemas. The SDK types the
 * answers, but an extension is code OpenWaggle does not own: it can resolve `undefined` or
 * anything else. Each answer's container is decoded before it is read, so a malformed one fails
 * the operation as `unavailable` and never becomes a defect. The notes inside a list or a search
 * are decoded one by one (`extension-memory-notes.ts`), so one bad note is left out and the rest
 * stay.
 */
import { Schema } from '@shared/schema'

export const listAnswerSchema = Schema.Struct({ notes: Schema.Array(Schema.Unknown) })

export const searchAnswerSchema = Schema.Struct({ results: Schema.Array(Schema.Unknown) })

export const saveAnswerSchema = Schema.Struct({
  note: Schema.Unknown,
  replaced: Schema.Array(Schema.String),
})

export const deleteAnswerSchema = Schema.Struct({ deleted: Schema.Array(Schema.String) })

const noteScopeSchema = Schema.Union([
  Schema.Struct({ kind: Schema.Literal('personal') }),
  Schema.Struct({ kind: Schema.Literal('project'), projectPath: Schema.String }),
])

export const sourceSessionAnswerSchema = Schema.Struct({
  notes: Schema.Array(Schema.Struct({ scope: noteScopeSchema, note: Schema.Unknown })),
})

export const statusAnswerSchema = Schema.Union([
  Schema.Struct({ state: Schema.Literal('ready') }),
  Schema.Struct({ state: Schema.Literal('needs-setup'), message: Schema.String }),
  Schema.Struct({ state: Schema.Literal('unavailable'), message: Schema.String }),
])

/** `setLoad` answers with nothing; whatever it resolves with is not read. */
export const unreadAnswerSchema = Schema.Unknown
