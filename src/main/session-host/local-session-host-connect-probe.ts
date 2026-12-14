import net from 'node:net'

/** How long a bare connection attempt may take before the endpoint counts as not listening. */
const CONNECT_PROBE_TIMEOUT_MS = 250

/**
 * Connects and closes: whether anything is listening at `endpoint` right now. This answers
 * endpoint liveness only; a full probe handshake answers whether a compatible Host lives there.
 */
export async function canConnectToLocalSessionHost(endpoint: string, signal?: AbortSignal) {
  return (await probeLocalSessionHostEndpoint(endpoint, signal)) === 'listening'
}

/** Codes a connect fails with when nothing listens at the endpoint: no socket file, or no pipe. */
const NO_LISTENER_CODES: ReadonlySet<unknown> = new Set(['ECONNREFUSED', 'ENOENT'])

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

type EndpointProbe = 'listening' | 'no-listener' | 'unknown'

function probeLocalSessionHostEndpoint(endpoint: string, signal?: AbortSignal) {
  return new Promise<EndpointProbe>((resolve) => {
    signal?.throwIfAborted()
    const socket = net.createConnection(endpoint)
    const abort = () => {
      clearTimeout(timer)
      socket.destroy()
      resolve('unknown')
    }
    const settle = () => signal?.removeEventListener('abort', abort)
    const timer = setTimeout(() => {
      settle()
      socket.destroy()
      resolve('unknown')
    }, CONNECT_PROBE_TIMEOUT_MS)
    socket.once('connect', () => {
      clearTimeout(timer)
      settle()
      socket.destroy()
      resolve('listening')
    })
    socket.once('error', (error: NodeJS.ErrnoException) => {
      clearTimeout(timer)
      settle()
      resolve(NO_LISTENER_CODES.has(error.code) ? 'no-listener' : 'unknown')
    })
    signal?.addEventListener('abort', abort, { once: true })
  })
}
