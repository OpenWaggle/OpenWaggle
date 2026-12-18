import * as NodeSocket from '@effect/platform-node/NodeSocket'
import * as Effect from 'effect/Effect'
import type * as Socket from 'effect/socket/Socket'
import { runEffectWithAbortSignal } from '../utils/run-effect-with-abort-signal'

/** How long a bare connection attempt may take before the endpoint counts as not listening. */
const CONNECT_PROBE_TIMEOUT_MS = 250

/** Codes a connect fails with when nothing listens at the endpoint: no socket file, or no pipe. */
const NO_LISTENER_CODES: ReadonlySet<unknown> = new Set(['ECONNREFUSED', 'ENOENT'])

type EndpointProbe = 'listening' | 'no-listener' | 'unknown'

const LISTENING: EndpointProbe = 'listening'
const NO_LISTENER: EndpointProbe = 'no-listener'
const UNKNOWN: EndpointProbe = 'unknown'

/** The system code of a socket's open failure, which Effect keeps as the failure's cause. */
function openFailureCode(error: Socket.SocketError) {
  const { reason } = error
  if (reason._tag !== 'SocketOpenError' || reason.kind !== 'Unknown') return undefined
  const { cause } = reason
  return typeof cause === 'object' && cause !== null && 'code' in cause ? cause.code : undefined
}

/** Opens a connection (acquiring the reader connects) and closes it with the scope. */
function probeWithin(endpoint: string) {
  return Effect.scoped(
    Effect.flatMap(
      NodeSocket.makeNet({ path: endpoint, openTimeout: CONNECT_PROBE_TIMEOUT_MS }),
      (socket) => socket.reader,
    ),
  ).pipe(
    Effect.as(LISTENING),
    Effect.catchTag('SocketError', (error) =>
      Effect.succeed(NO_LISTENER_CODES.has(openFailureCode(error)) ? NO_LISTENER : UNKNOWN),
    ),
    Effect.orElseSucceed(() => UNKNOWN),
  )
}

async function probeLocalSessionHostEndpoint(endpoint: string, signal?: AbortSignal) {
  signal?.throwIfAborted()
  // An abort mid-probe answers that nothing is known, as a timeout does.
  return runEffectWithAbortSignal(probeWithin(endpoint), signal).catch(() => UNKNOWN)
}

/**
 * Connects and closes: whether anything is listening at `endpoint` right now. This answers
 * endpoint liveness only; a full probe handshake answers whether a compatible Host lives there.
 */
export async function canConnectToLocalSessionHost(endpoint: string, signal?: AbortSignal) {
  return (await probeLocalSessionHostEndpoint(endpoint, signal)) === 'listening'
}

/**
 * Whether the endpoint refuses a connection outright (ECONNREFUSED, or ENOENT for a socket file
 * or pipe that is gone): nothing listens there. A connect that times out says nothing, since a
 * frozen Host's full backlog stalls it, so it counts as `unknown` with any other failure.
 */
export async function localSessionHostEndpointHasNoListener(
  endpoint: string,
  signal?: AbortSignal,
) {
  return (await probeLocalSessionHostEndpoint(endpoint, signal)) === 'no-listener'
}
