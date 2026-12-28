import { decodeUnknownExactOrThrow, Schema, SchemaCheck } from '@shared/schema'
import { USER_LOOKUP_RESULTS } from '@shared/domain/stale-session-host'
import { LOCAL_HOST_CONTRACT_VERSION } from '@shared/types/local-host'

const nonNegativeIntegerSchema = Schema.Number.pipe(
  Schema.check(SchemaCheck.int()),
  Schema.check(SchemaCheck.nonNegative()),
)

const processIdSchema = Schema.Number.pipe(
  Schema.check(SchemaCheck.int()),
  Schema.check(SchemaCheck.positive()),
)

/** Ask the Session Host to stop: it accepts no new work and exits once its active work ends. */
const localHostStopRequestSchema = Schema.Struct({
  contractVersion: Schema.Literal(LOCAL_HOST_CONTRACT_VERSION),
  operation: Schema.Literal('stop'),
  /**
   * `update`: the stop that installing an update sends, from the desktop app, `openwaggle update`
   * or the install script (ADR 0047). It has a deadline and answers with the Host's process id.
   * `restart` (revision 41): the stop of a Session Host restart (ADR 0110). It interrupts the
   * Host's Runs at once, has the update's deadline and answers with the Host's process id.
   */
  purpose: Schema.optionalKey(Schema.Literals(['update', 'restart'])),
})

/**
 * Ask the Session Host how it is (revision 41, ADR 0110): who it is, its process, whether a
 * process it starts can look up its user, and the work a restart would stop.
 */
const localHostStatusRequestSchema = Schema.Struct({
  contractVersion: Schema.Literal(LOCAL_HOST_CONTRACT_VERSION),
  operation: Schema.Literal('status'),
})

export const localHostRequestSchema = Schema.Union([
  localHostStopRequestSchema,
  localHostStatusRequestSchema,
])

const localHostStopResponseSchema = Schema.Struct({
  contractVersion: Schema.Literal(LOCAL_HOST_CONTRACT_VERSION),
  operation: Schema.Literal('stop'),
  hostInstanceId: Schema.String,
  /** Runs the Host waits for before it exits; `null` when it could not count them. */
  blockingRuns: Schema.NullOr(nonNegativeIntegerSchema),
  /** Running Actions, such as dev servers, the Host also waits for. */
  blockingActions: nonNegativeIntegerSchema,
  /**
   * The Host's process id, sent only for an update or restart stop, so the caller can wait for
   * that process to exit (ADR 0047, ADR 0110).
   */
  processId: Schema.optionalKey(processIdSchema),
})

const localHostStatusResponseSchema = Schema.Struct({
  contractVersion: Schema.Literal(LOCAL_HOST_CONTRACT_VERSION),
  operation: Schema.Literal('status'),
  hostInstanceId: Schema.String,
  processId: processIdSchema,
  /** What `/usr/bin/id -un`, run by the Host now, found; `unknown` off macOS (ADR 0110). */
  userLookup: Schema.Literals(USER_LOOKUP_RESULTS),
  /** Sessions with an active Run; `null` when the Host could not count them. */
  activeRuns: Schema.NullOr(nonNegativeIntegerSchema),
  runningActions: nonNegativeIntegerSchema,
  /** The Host already refuses new work and exits once its work ends. */
  draining: Schema.Boolean,
})

export const localHostResponseSchema = Schema.Union([
  localHostStopResponseSchema,
  localHostStatusResponseSchema,
])

export function decodeLocalHostResponse(value: unknown) {
  return decodeUnknownExactOrThrow(localHostResponseSchema, value)
}
