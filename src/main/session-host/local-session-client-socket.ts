import * as NodeSocket from '@effect/platform-node/NodeSocket'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Latch from 'effect/Latch'
import * as Scope from 'effect/Scope'
import * as Socket from 'effect/socket/Socket'
import { LocalSessionHostUnavailableError } from './local-session-client-protocol-error'
import { SessionHostUnreachableError } from './session-host-unreachable-error'

export class LocalSessionHostConnectionClosedError extends SessionHostUnreachableError {
  override readonly name = 'LocalSessionHostConnectionClosedError'
  readonly code = 'ECONNRESET'

  constructor() {
    super('Local Session Host connection closed.')
  }
}

/** What a socket failure means to a caller: Node's own error, or a plain close. */
function socketFailure(error: Socket.SocketError) {
  const reason = error.reason
  if (reason._tag === 'SocketCloseError') return new LocalSessionHostConnectionClosedError()
  return reason.cause instanceof Error ? reason.cause : new Error(String(reason.cause))
}

/** Effect's Node writer destroys its socket for a close event with the normal code (1000). */
const DESTROY = new Socket.CloseEvent(1000)

interface ClientSocketListeners {
  readonly data: (chunk: Uint8Array) => void
  readonly close: (error: Error) => void
}

/**
 * One client connection to the Local Session Host over Effect's `Socket`. It reads only while
 * resumed (the frame reader resumes it while a caller waits for a frame and pauses it once one is
 * delivered), so a consumer that falls behind leaves the Host's frames in the kernel, as the
 * paused Node socket did. A write on a destroyed connection fails (the patched NodeSocket,
 * DEPENDENCIES.md); once the connection is closed, a write fails at once instead of waiting for
 * the reconnect Effect's client socket would otherwise wait for.
 */
export class LocalSessionClientSocket {
  readonly #scope: Scope.Closeable
  readonly #writer: Socket.Writer
  /** @internal Open while the pump may read. */
  readonly reading = Latch.makeUnsafe(false)
  #listeners: ClientSocketListeners | null = null
  #closeReason: Error | null = null

  constructor(scope: Scope.Closeable, writer: Socket.Writer) {
    this.#scope = scope
    this.#writer = writer
  }

  /** Delivers what the pump reads to `listeners`; one reader per socket. */
  listen(listeners: ClientSocketListeners) {
    this.#listeners = listeners
    if (this.#closeReason) listeners.close(this.#closeReason)
  }

  #resumed = false

  /** @internal Whether the pump may pull again without waiting for {@link reading}. */
  get resumed() {
    return this.#resumed
  }

  pause() {
    this.#resumed = false
    this.reading.closeUnsafe()
  }

  resume() {
    this.#resumed = true
    this.reading.openUnsafe()
  }

  /** Resolves once Node takes the bytes (after a `drain` when its buffer is full); rejects once closed. */
  write(bytes: Uint8Array) {
    if (this.#closeReason) return Promise.reject(this.#closeReason)
    return Effect.runPromise(this.#writer.write(bytes).pipe(Effect.mapError(socketFailure)))
  }

  /** Closes the connection; a pending read fails with `error`, or as a plain close. */
  destroy(error?: Error) {
    this.closeWith(error ?? new LocalSessionHostConnectionClosedError())
  }

  /**
   * @internal The pump's end, or {@link destroy}. The first reason wins. The Node socket is
   * destroyed at once, as the client's `socket.destroy()` was before ADR 0083; the scope's
   * finalizers alone would end it gracefully (`end`, then `destroySoon`) a turn later.
   */
  closeWith(reason: Error) {
    if (this.#closeReason) return
    this.#closeReason = reason
    this.#listeners?.close(reason)
    Effect.runSync(Effect.ignore(this.#writer.write(DESTROY)))
    void Effect.runPromise(Scope.close(this.#scope, Exit.void))
  }

  /** @internal Called by the pump for each chunk it reads. */
  received(chunk: Uint8Array) {
    if (!this.#closeReason) this.#listeners?.data(chunk)
  }
}

function abortError(signal?: AbortSignal) {
  if (signal?.reason instanceof Error) return signal.reason
  const error = new Error('Local Session Host connection aborted.')
  error.name = 'AbortError'
  return error
}

/**
 * Connects to `endpoint` within `timeoutMs`. A refused or missing endpoint rejects with Node's own
 * error (`ECONNREFUSED`, `ENOENT`), which callers read to decide the Host is not running.
 */
export async function connectLocalSessionSocket(
  endpoint: string,
  timeoutMs: number,
  signal?: AbortSignal,
) {
  signal?.throwIfAborted()
  const scope = Effect.runSync(Scope.make())
  const connecting = Effect.gen(function* () {
    const effectSocket = yield* NodeSocket.makeNet({ path: endpoint })
    const reader = yield* effectSocket.reader
    const writer = yield* effectSocket.writer
    const socket = new LocalSessionClientSocket(scope, writer)
    // One pull per chunk Node read (8 KiB on a Unix socket): the latch is awaited only while the
    // reader is paused, not before every pull.
    const pump = Effect.andThen(
      socket.reading.await,
      Effect.forever(
        Effect.flatMap(reader.pull, (chunks) => {
          for (const chunk of chunks) {
            socket.received(typeof chunk === 'string' ? new TextEncoder().encode(chunk) : chunk)
          }
          return socket.resumed ? Effect.void : socket.reading.await
        }),
      ),
    ).pipe(Effect.catch((error) => Effect.sync(() => socket.closeWith(socketFailure(error)))))
    yield* Effect.forkIn(pump, scope)
    return socket
  }).pipe(Scope.provide(scope), Effect.mapError(socketFailure))
  const run = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    run.abort()
  }, timeoutMs)
  const abort = () => run.abort()
  signal?.addEventListener('abort', abort, { once: true })
  try {
    return await Effect.runPromise(connecting, { signal: run.signal })
  } catch (error) {
    await Effect.runPromise(Scope.close(scope, Exit.void))
    if (signal?.aborted) throw abortError(signal)
    if (timedOut) {
      throw new LocalSessionHostUnavailableError('Timed out connecting to the Local Session Host.')
    }
    throw error
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', abort)
  }
}
