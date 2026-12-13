import { Schema, SchemaCheck } from '@shared/schema'
import { terminalIdSchema, terminalOwnerKeySchema } from '../terminal-requests'

/**
 * The terminal area's machine streams and acknowledgements (revision 35, ADR 0079, package B).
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

/** `TerminalPaneEvent`, as a terminal stream frame carries it. */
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
  // The pages missed an event their stream refused: they open the terminal again (plan §4.1).
  Schema.Struct({ type: Schema.Literal('reattach-required') }),
])

const MAX_PAGE_SURFACE_LENGTH = 32
/** How many pages of one desktop app may watch one terminal; a terminal has one pane at a time. */
const MAX_SURFACES_PER_TERMINAL_EVENT = 64

/**
 * One window page of the desktop app: `<WebContents id>.<page load>`. The page load part changes
 * on every reload, so a late detach of the old page never detaches the new one.
 */
export const terminalPageSurfaceSchema = Schema.String.pipe(
  Schema.check(SchemaCheck.maxLength(MAX_PAGE_SURFACE_LENGTH)),
  Schema.check(SchemaCheck.pattern(/^\d+\.\d+$/)),
)

const terminalActivitySummarySchema = Schema.Struct({
  ownerKey: terminalOwnerKeySchema,
  terminalId: terminalIdSchema,
  activityStatus: Schema.Literals(['unknown', 'idle', 'running']),
  processName: Schema.NullOr(Schema.String),
  ports: Schema.Array(Schema.Number),
  portPreviews: Schema.optionalKey(Schema.Array(terminalPortPreviewSchema)),
  projectActionPending: Schema.Boolean,
})

/**
 * Terminal output and runtime events, one stream per terminal and desktop connection (plan
 * §4.1). `surfaces` names the pages of that app the event is for.
 */
export const TERMINAL_MACHINE_STREAMS = {
  'terminal-event': Schema.Struct({
    ownerKey: terminalOwnerKeySchema,
    terminalId: terminalIdSchema,
    event: terminalRuntimeEventSchema,
    surfaces: Schema.Array(terminalPageSurfaceSchema).pipe(
      Schema.check(SchemaCheck.minItems(1)),
      Schema.check(SchemaCheck.maxItems(MAX_SURFACES_PER_TERMINAL_EVENT)),
    ),
  }),
  /**
   * The activity of every terminal, as `terminal:get-activity-snapshot` answers it, one stream per
   * desktop connection. Each event is a full snapshot, so the Host sends only the latest one.
   */
  'terminal-activity': Schema.Struct({
    revision: offsetSchema,
    summaries: Schema.Array(terminalActivitySummarySchema),
    truncated: Schema.Boolean,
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
