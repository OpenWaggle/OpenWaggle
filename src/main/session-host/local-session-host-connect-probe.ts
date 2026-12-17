import * as NodeSocket from '@effect/platform-node/NodeSocket'
import * as Effect from 'effect/Effect'
import { runEffectWithAbortSignal } from '../utils/run-effect-with-abort-signal'

/** How long a bare connection attempt may take before the endpoint counts as not listening. */
const CONNECT_PROBE_TIMEOUT_MS = 250

/** Opens a connection (acquiring the reader connects) and closes it with the scope. */
function connectsWithin(endpoint: string) {
  return Effect.scoped(
    Effect.flatMap(
      NodeSocket.makeNet({ path: endpoint, openTimeout: CONNECT_PROBE_TIMEOUT_MS }),
      (socket) => socket.reader,
    ),
  ).pipe(
    Effect.as(true),
    Effect.orElseSucceed(() => false),
  )
}

/**
 * Connects and closes: whether anything is listening at `endpoint` right now. This answers
 * endpoint liveness only; a full probe handshake answers whether a compatible Host lives there.
 */
export async function canConnectToLocalSessionHost(endpoint: string, signal?: AbortSignal) {
  signal?.throwIfAborted()
  // An abort mid-probe answers "not listening", as a timeout does.
  return runEffectWithAbortSignal(connectsWithin(endpoint), signal).catch(() => false)
}
