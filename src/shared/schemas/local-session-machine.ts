import { Schema, SchemaCheck, unknownField } from '@shared/schema'
import { hostUiWireValueSchema } from './host-ui-protocol'
import {
  DESKTOP_RELAY_MACHINE_STREAM_ACKS,
  DESKTOP_RELAY_MACHINE_STREAMS,
} from './machine-streams/desktop-relay'
import { TERMINAL_MACHINE_STREAM_ACKS, TERMINAL_MACHINE_STREAMS } from './machine-streams/terminal'
import {
  WORKSPACE_FILES_MACHINE_STREAM_ACKS,
  WORKSPACE_FILES_MACHINE_STREAMS,
} from './machine-streams/workspace-files'
import { sessionInputIdSchema } from './session-input'

/** Long enough for `terminal:<ownerKey>:<terminalId>`, whose parts are bounded too. */
export const MACHINE_LANE_KEY_MAX_LENGTH = 1024
export const MAX_MACHINE_ARGUMENTS = 16
export const MACHINE_CHANNEL_MAX_LENGTH = 128

/**
 * Every kind of machine stream with the schema of the event it carries, folded from the areas'
 * declarations in `machine-streams/<area>.ts`. An area changes its streams in its own file; a new
 * area's file is one line here.
 */
export const MACHINE_STREAM_EVENT_SCHEMAS = {
  ...TERMINAL_MACHINE_STREAMS,
  ...WORKSPACE_FILES_MACHINE_STREAMS,
  ...DESKTOP_RELAY_MACHINE_STREAMS,
}

type MachineStreamEventSchemas = typeof MACHINE_STREAM_EVENT_SCHEMAS

function isMachineStreamKind(kind: string): kind is keyof MachineStreamEventSchemas {
  return Object.hasOwn(MACHINE_STREAM_EVENT_SCHEMAS, kind)
}

/** The kinds of machine stream, which the stream types derive from too. */
export const MACHINE_STREAM_KINDS = Object.keys(MACHINE_STREAM_EVENT_SCHEMAS).filter(
  isMachineStreamKind,
)

/** Whether `event` is what a stream of `kind` carries. */
export function isMachineStreamEvent<Kind extends keyof MachineStreamEventSchemas>(
  kind: Kind,
  event: unknown,
): event is MachineStreamEventSchemas[Kind]['Type'] {
  return Schema.is(MACHINE_STREAM_EVENT_SCHEMAS[kind])(event)
}

const nonNegativeInteger = Schema.Number.pipe(
  Schema.check(SchemaCheck.int()),
  Schema.check(SchemaCheck.greaterThanOrEqualTo(0)),
)

/**
 * A request on the persistent desktop connection (revision 35, ADR 0079). It names a channel the
 * window would have answered itself, with Host UI style arguments; frames with the same `laneKey`
 * run one after another, and different lanes run side by side. The Host answers a channel it does
 * not know with an error frame for that request, so the connection stays open.
 */
export const localSessionMachineFrameSchema = Schema.Struct({
  kind: Schema.Literal('machine'),
  requestId: sessionInputIdSchema,
  channel: Schema.String.pipe(
    Schema.check(SchemaCheck.minLength(1)),
    Schema.check(SchemaCheck.maxLength(MACHINE_CHANNEL_MAX_LENGTH)),
  ),
  laneKey: Schema.String.pipe(
    Schema.check(SchemaCheck.minLength(1)),
    Schema.check(SchemaCheck.maxLength(MACHINE_LANE_KEY_MAX_LENGTH)),
  ),
  args: Schema.Array(hostUiWireValueSchema).pipe(
    Schema.check(SchemaCheck.maxItems(MAX_MACHINE_ARGUMENTS)),
  ),
})

/**
 * What a `stream-ack` frame acknowledges. `received` returns the stream's credit: the client read
 * every frame up to sequence `through`. The areas add the acknowledgements their streams' owners
 * handle, such as the renderer's `terminal-output`, each with its own `kind`.
 */
export const machineStreamAckSchema = Schema.Union([
  Schema.Struct({ kind: Schema.Literal('received'), through: nonNegativeInteger }),
  ...TERMINAL_MACHINE_STREAM_ACKS,
  ...WORKSPACE_FILES_MACHINE_STREAM_ACKS,
  ...DESKTOP_RELAY_MACHINE_STREAM_ACKS,
])

export const localSessionStreamAckFrameSchema = Schema.Struct({
  kind: Schema.Literal('stream-ack'),
  streamId: sessionInputIdSchema,
  ack: machineStreamAckSchema,
})

/**
 * A machine stream frame as the desktop app reads it. `event` is checked against its kind's
 * schema (`isMachineStreamEvent`) before the stream's owner gets it.
 */
export const localSessionStreamFrameSchema = Schema.Struct({
  kind: Schema.Literal('stream'),
  streamId: sessionInputIdSchema,
  seq: nonNegativeInteger,
  data: Schema.Struct({
    kind: Schema.Literals(MACHINE_STREAM_KINDS),
    event: unknownField,
  }),
})

/**
 * What every stream frame carries whatever its data, so the client returns the credit of a frame
 * whose data it could not read.
 */
export const localSessionStreamFrameHeaderSchema = Schema.Struct({
  kind: Schema.Literal('stream'),
  streamId: Schema.String,
  seq: nonNegativeInteger,
})

/** The answer to a `machine` frame, inside a `response` frame with the same request id. */
export const localSessionMachineResultSchema = Schema.Struct({
  contract: Schema.Literal('machine-v1'),
  channel: Schema.String,
  result: hostUiWireValueSchema,
})
