import { Buffer } from 'node:buffer'
import { TERMINAL } from '@shared/constants/resource-limits'
import { type DecodingSchema, decodeUnknownOrThrow, safeDecodeUnknown } from '@shared/schema'
import { terminalPageSurfaceSchema } from '@shared/schemas/machine-streams/terminal'
import {
  terminalInputIdentitySchema,
  terminalInputIntentSchema,
} from '@shared/schemas/terminal-requests'
import { type TerminalInputIdentity, terminalKeyOf } from '@shared/types/terminal'
import * as Effect from 'effect/Effect'
import { TerminalEventSink, terminalSurfaceIdOf } from '../ports/terminal-event-sink'
import {
  TerminalNewShellRefusedError,
  TerminalService,
  type TerminalServiceShape,
} from '../ports/terminal-service'
import { tryGetSessionHostEventRuntime } from '../session-host/session-host-events'
import type { HostMachineDispatchContext } from './host-machine-connection'
import {
  type HostTerminalConnections,
  makeHostTerminalConnections,
} from './host-terminal-connections'
import {
  terminalCloseSchema,
  terminalInputReleaseSchema,
  terminalOpenInputSchema,
  terminalOwnerMigrationSchema,
  terminalOwnerSchema,
  terminalResizeSchema,
  terminalWriteSchema,
} from './host-terminal-schemas'
import { requireHostUiArgCount } from './host-ui-operation-validation'
import { recordUsageStatisticsObservation } from './usage-statistics-recording'

const OPEN_ARGUMENTS = 2
const OWNER_ARGUMENTS = 2
const DETACH_ARGUMENTS = 3
const RESIZE_ARGUMENTS = 4
const CLOSE_ARGUMENTS = 3
const WRITE_MIN_ARGUMENTS = 3
const WRITE_MAX_ARGUMENTS = 5
const SEND_NOW_MAX_ARGUMENTS = 3

function decode<A>(schema: DecodingSchema<A>, value: unknown) {
  return Effect.try(() => decodeUnknownOrThrow(schema, value))
}

const connectionsByService = new WeakMap<TerminalServiceShape, HostTerminalConnections>()

function holdHostForTerminals() {
  try {
    return tryGetSessionHostEventRuntime()?.liveness.acquire('terminal') ?? null
  } catch {
    // The Host is stopping, and its terminals close with it.
    return null
  }
}

/** The desktop connections of one terminal service (one per Host runtime). */
function terminalConnectionsOf(service: TerminalServiceShape) {
  const existing = connectionsByService.get(service)
  if (existing) return existing
  const connections = makeHostTerminalConnections({
    detachSurface: (surfaceId) => Effect.runPromise(service.detachSurface(surfaceId)),
    hasLiveTerminals: service.hasLiveTerminals,
    closeOrphanedTerminals: () => Effect.runPromise(service.closeAll()),
    holdHost: holdHostForTerminals,
  })
  connectionsByService.set(service, connections)
  return connections
}

/** The terminal service, with the calling connection bound to receive its events. */
function terminalHost(context: HostMachineDispatchContext) {
  return Effect.gen(function* () {
    const service = yield* TerminalService
    const sink = yield* TerminalEventSink
    yield* sink.bindConnection(context.connection)
    const connections = terminalConnectionsOf(service)
    connections.track(context.connection)
    return { service, connections }
  })
}

function decodeOwner(ownerKey: unknown, terminalId: unknown) {
  return decode(terminalOwnerSchema, { ownerKey, terminalId })
}

/** `terminal:open` and `terminal:restart`: the calling page watches the terminal from now on. */
export function openTerminalOperation(
  kind: 'open' | 'restart',
  args: readonly unknown[],
  context: HostMachineDispatchContext,
) {
  return Effect.gen(function* () {
    yield* requireHostUiArgCount(args, OPEN_ARGUMENTS)
    const input = yield* decode(terminalOpenInputSchema, args[0])
    const pageSurface = yield* decode(terminalPageSurfaceSchema, args[1])
    const { service, connections } = yield* terminalHost(context)
    const surfaceId = terminalSurfaceIdOf(context.connection.connectionId, pageSurface)
    connections.pageAttached(context.connection, pageSurface)
    yield* service.attachSurface(terminalKeyOf(input.ownerKey, input.terminalId), surfaceId)
    const opening =
      kind === 'restart'
        ? service.restart(input)
        : service
            .open(input, { refuseNewShell: isHostDraining })
            .pipe(
              Effect.tap(() =>
                recordUsageStatisticsObservation({ kind: 'feature', flag: 'terminal' }),
              ),
            )
    return yield* opening.pipe(
      Effect.tapError((error) =>
        error instanceof TerminalNewShellRefusedError
          ? service.detachTerminal(input.ownerKey, input.terminalId, surfaceId)
          : Effect.void,
      ),
      // The open runs to its end (it is uninterruptible), so its connection may have closed
      // meanwhile, after the Host detached that connection's pages: nobody would detach this one.
      Effect.ensuring(
        Effect.suspend(() =>
          context.signal?.aborted === true
            ? service.detachSurface(surfaceId).pipe(Effect.ignore)
            : Effect.void,
        ),
      ),
    )
  })
}

/** Whether the Session Host drains for an update or a stop: it starts no new shell then. */
function isHostDraining() {
  return tryGetSessionHostEventRuntime()?.liveness.isDraining() ?? false
}

export function detachTerminalOperation(
  args: readonly unknown[],
  context: HostMachineDispatchContext,
) {
  return Effect.gen(function* () {
    yield* requireHostUiArgCount(args, DETACH_ARGUMENTS)
    const [ownerKey, terminalId, page] = args
    const owner = yield* decodeOwner(ownerKey, terminalId)
    const pageSurface = yield* decode(terminalPageSurfaceSchema, page)
    const { service } = yield* terminalHost(context)
    yield* service.detachTerminal(
      owner.ownerKey,
      owner.terminalId,
      terminalSurfaceIdOf(context.connection.connectionId, pageSurface),
    )
  })
}

/** A page of the desktop app reloaded, crashed or closed: it watches nothing any more. */
export function detachSurfaceOperation(
  args: readonly unknown[],
  context: HostMachineDispatchContext,
) {
  return Effect.gen(function* () {
    yield* requireHostUiArgCount(args, 1)
    const pageSurface = yield* decode(terminalPageSurfaceSchema, args[0])
    const { service, connections } = yield* terminalHost(context)
    yield* service.detachSurface(terminalSurfaceIdOf(context.connection.connectionId, pageSurface))
    connections.pageDetached(context.connection, pageSurface)
  })
}

export function resizeTerminalOperation(
  args: readonly unknown[],
  context: HostMachineDispatchContext,
) {
  return Effect.gen(function* () {
    yield* requireHostUiArgCount(args, RESIZE_ARGUMENTS)
    const [ownerKey, terminalId, cols, rows] = args
    const decoded = yield* decode(terminalResizeSchema, { ownerKey, terminalId, cols, rows })
    const { service } = yield* terminalHost(context)
    yield* service.resize(decoded.ownerKey, decoded.terminalId, decoded.cols, decoded.rows)
  })
}

/** `terminal:clear` and `terminal:assess-close`: one terminal, by owner and id. */
export function terminalOwnerOperation(
  kind: 'clear' | 'assess-close',
  args: readonly unknown[],
  context: HostMachineDispatchContext,
) {
  return Effect.gen(function* () {
    yield* requireHostUiArgCount(args, OWNER_ARGUMENTS)
    const owner = yield* decodeOwner(args[0], args[1])
    const { service } = yield* terminalHost(context)
    if (kind === 'assess-close') return yield* service.assessClose(owner.ownerKey, owner.terminalId)
    yield* service.clear(owner.ownerKey, owner.terminalId)
    return undefined
  })
}

export function closeTerminalOperation(
  args: readonly unknown[],
  context: HostMachineDispatchContext,
) {
  return Effect.gen(function* () {
    yield* requireHostUiArgCount(args, CLOSE_ARGUMENTS)
    const [ownerKey, terminalId, deleteHistory] = args
    const decoded = yield* decode(terminalCloseSchema, { ownerKey, terminalId, deleteHistory })
    const { service } = yield* terminalHost(context)
    yield* service.close(decoded.ownerKey, decoded.terminalId, decoded.deleteHistory)
  })
}

function rejectedWrite(
  reason: 'empty' | 'input-too-large',
  identity: TerminalInputIdentity | undefined,
) {
  return {
    status: 'rejected',
    acceptedBytes: 0,
    reason,
    ...(identity === undefined ? {} : { identity }),
  } as const
}

/** Input, with the byte limits and the idempotency rule the window applied before. */
export function writeTerminalOperation(
  args: readonly unknown[],
  context: HostMachineDispatchContext,
) {
  return Effect.gen(function* () {
    yield* requireHostUiArgCount(args, WRITE_MIN_ARGUMENTS, WRITE_MAX_ARGUMENTS)
    const [ownerKey, terminalId, data, rawIdentity, rawIntent] = args
    const owner = yield* decodeOwner(ownerKey, terminalId)
    const identity =
      rawIdentity === undefined
        ? undefined
        : yield* decode(terminalInputIdentitySchema, rawIdentity)
    const intent =
      rawIntent === undefined ? undefined : yield* decode(terminalInputIntentSchema, rawIntent)
    if (intent !== undefined && identity === undefined) {
      return yield* Effect.fail(
        new Error('Semantic terminal input requires an idempotency identity.'),
      )
    }
    const parsed = safeDecodeUnknown(terminalWriteSchema, data)
    const byteLimit =
      intent?.kind === 'project-action'
        ? TERMINAL.MAX_PROJECT_ACTION_INPUT_BYTES
        : TERMINAL.MAX_INPUT_BYTES
    if (
      !parsed.success ||
      (typeof data === 'string' && Buffer.byteLength(data, 'utf8') > byteLimit)
    ) {
      return rejectedWrite(
        typeof data === 'string' && data.length === 0 ? 'empty' : 'input-too-large',
        identity,
      )
    }
    if (parsed.data.length === 0) return rejectedWrite('empty', identity)
    const { service } = yield* terminalHost(context)
    return yield* service.write(owner.ownerKey, owner.terminalId, parsed.data, identity, intent)
  })
}

export function sendTerminalInputNowOperation(
  args: readonly unknown[],
  context: HostMachineDispatchContext,
) {
  return Effect.gen(function* () {
    yield* requireHostUiArgCount(args, OWNER_ARGUMENTS, SEND_NOW_MAX_ARGUMENTS)
    const [ownerKey, terminalId, incarnation] = args
    const decoded = yield* decode(terminalInputReleaseSchema, {
      ownerKey,
      terminalId,
      ...(incarnation === undefined ? {} : { incarnation }),
    })
    const { service } = yield* terminalHost(context)
    return yield* service.sendInputNow(decoded.ownerKey, decoded.terminalId, decoded.incarnation)
  })
}

export function migrateTerminalOwnerOperation(
  args: readonly unknown[],
  context: HostMachineDispatchContext,
) {
  return Effect.gen(function* () {
    yield* requireHostUiArgCount(args, OWNER_ARGUMENTS)
    const decoded = yield* decode(terminalOwnerMigrationSchema, {
      fromOwnerKey: args[0],
      toOwnerKey: args[1],
    })
    const { service } = yield* terminalHost(context)
    return yield* service.migrateOwner(decoded.fromOwnerKey, decoded.toOwnerKey)
  })
}

/** Binds the caller first, so it also receives every later activity snapshot. */
export function terminalActivitySnapshotOperation(
  args: readonly unknown[],
  context: HostMachineDispatchContext,
) {
  return Effect.gen(function* () {
    yield* requireHostUiArgCount(args, 0)
    const { service } = yield* terminalHost(context)
    return yield* service.getActivitySnapshot()
  })
}

/** The desktop app's clean quit: every terminal closes now, with its history kept. */
export function closeAllTerminalsOperation(
  args: readonly unknown[],
  context: HostMachineDispatchContext,
) {
  return Effect.gen(function* () {
    yield* requireHostUiArgCount(args, 0)
    const { service } = yield* terminalHost(context)
    yield* service.closeAll()
  })
}
