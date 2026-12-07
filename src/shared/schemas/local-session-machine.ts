import { Schema, SchemaCheck, unknownField } from '@shared/schema'
import { hostUiWireValueSchema } from './host-ui-protocol'
import { sessionInputIdSchema } from './session-input'
import { terminalIdSchema, terminalOwnerKeySchema } from './terminal-requests'

/** Long enough for `terminal:<ownerKey>:<terminalId>`, whose parts are bounded too. */
export const MACHINE_LANE_KEY_MAX_LENGTH = 1024
export const MAX_MACHINE_ARGUMENTS = 16
export const MACHINE_CHANNEL_MAX_LENGTH = 128

/** The kinds of machine stream, in one list that the stream types derive from too. */
export const MACHINE_STREAM_KINDS = ['terminal-event', 'workspace-files-changed'] as const

const nonNegativeInteger = Schema.Number.pipe(
  Schema.check(SchemaCheck.int()),
  Schema.check(SchemaCheck.greaterThanOrEqualTo(0)),
)

/**
 * A request on the persistent desktop connection (revision 34, ADR 0079). It names a channel the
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
 * every frame up to sequence `through`. `terminal-output` is the renderer's acknowledgement of
 * terminal output (`terminal:ack-output`), which the stream's owner handles.
 */
export const machineStreamAckSchema = Schema.Union([
  Schema.Struct({ kind: Schema.Literal('received'), through: nonNegativeInteger }),
  Schema.Struct({
    kind: Schema.Literal('terminal-output'),
    ownerKey: terminalOwnerKeySchema,
    terminalId: terminalIdSchema,
    outputGeneration: nonNegativeInteger,
    endOffset: nonNegativeInteger,
  }),
])

export const localSessionStreamAckFrameSchema = Schema.Struct({
  kind: Schema.Literal('stream-ack'),
  streamId: sessionInputIdSchema,
  ack: machineStreamAckSchema,
})

/**
 * A machine stream frame as the desktop app reads it. The stream's owner decodes `event`, since
 * the kind of the stream says what it carries.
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
