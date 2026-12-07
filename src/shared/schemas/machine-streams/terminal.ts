import { Schema, SchemaCheck } from '@shared/schema'
import { terminalIdSchema, terminalOwnerKeySchema } from '../terminal-requests'

/**
 * The terminal area's machine streams and acknowledgements (revision 34, ADR 0079, package B).
 * `local-session-machine.ts` folds every area's declarations into the stream kinds, the data
 * they carry and the `stream-ack` union, so the terminal area changes them here only.
 */

const offsetSchema = Schema.Number.pipe(
  Schema.check(SchemaCheck.int()),
  Schema.check(SchemaCheck.greaterThanOrEqualTo(0)),
)

const terminalReadinessSchema = Schema.Struct({
  phase: Schema.Literals(['spawning', 'awaiting-prompt', 'ready']),
  generation: offsetSchema,
})

const terminalPortPreviewSchema = Schema.Struct({
  host: Schema.String,
  port: Schema.Number,
  url: Schema.String,
})

/** `TerminalRuntimeEvent`, as a terminal stream frame carries it. */
const terminalRuntimeEventSchema = Schema.Union([
  Schema.Struct({
    type: Schema.Literal('output'),
    data: Schema.String,
    outputGeneration: offsetSchema,
    startOffset: offsetSchema,
    endOffset: offsetSchema,
  }),
  Schema.Struct({ type: Schema.Literal('exited'), exitCode: Schema.Number }),
  Schema.Struct({ type: Schema.Literal('closed') }),
  Schema.Struct({ type: Schema.Literal('cleared'), outputGeneration: offsetSchema }),
  Schema.Struct({
    type: Schema.Literal('readiness'),
    readiness: terminalReadinessSchema,
    inputIncarnation: Schema.optionalKey(Schema.String),
  }),
  Schema.Struct({ type: Schema.Literal('activity'), processName: Schema.NullOr(Schema.String) }),
  Schema.Struct({ type: Schema.Literal('ports'), ports: Schema.Array(Schema.Number) }),
  Schema.Struct({
    type: Schema.Literal('port-previews'),
    previews: Schema.Array(terminalPortPreviewSchema),
  }),
])

/** Terminal output and runtime events, one stream per attached terminal (plan §4.1). */
export const TERMINAL_MACHINE_STREAMS = {
  'terminal-event': Schema.Struct({
    ownerKey: terminalOwnerKeySchema,
    terminalId: terminalIdSchema,
    event: terminalRuntimeEventSchema,
  }),
}

/** The renderer wrote terminal output up to `endOffset` (`terminal:ack-output`). */
export const TERMINAL_MACHINE_STREAM_ACKS = [
  Schema.Struct({
    kind: Schema.Literal('terminal-output'),
    ownerKey: terminalOwnerKeySchema,
    terminalId: terminalIdSchema,
    outputGeneration: offsetSchema,
    endOffset: offsetSchema,
  }),
] as const
