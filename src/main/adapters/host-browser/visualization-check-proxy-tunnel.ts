import * as NodeSocket from '@effect/platform-node/NodeSocket'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Scope from 'effect/Scope'
import type * as Socket from 'effect/socket/Socket'

const CONNECT_TIMEOUT_MS = 10_000

/** Minimal duplex client socket surface from Node's HTTP `connect` event. */
export interface ProxyClientSocket {
  readonly destroyed: boolean
  readonly write: (chunk: string | Uint8Array) => boolean
  readonly end: (chunk?: string) => void
  readonly destroy: () => void
  readonly pause: () => void
  readonly resume: () => void
  readonly on: {
    (event: 'data', listener: (chunk: Uint8Array) => void): unknown
    (event: 'end' | 'close' | 'error' | 'drain', listener: () => void): unknown
  }
  readonly once: (event: 'drain' | 'close' | 'error', listener: () => void) => unknown
  readonly off: (event: 'drain' | 'close' | 'error', listener: () => void) => unknown
}

export interface ProxyTunnel {
  readonly write: (chunk: Uint8Array) => Promise<void>
  readonly onData: (listener: (chunk: Uint8Array) => void | Promise<void>) => void
  readonly onClose: (listener: () => void) => void
  readonly close: () => Promise<void>
}

export type ProxyTunnelDialer = (target: {
  readonly host: string
  readonly port: number
}) => Promise<ProxyTunnel>

export async function dialNetTunnel(target: { readonly host: string; readonly port: number }) {
  const scope = Effect.runSync(Scope.make())
  let dataListener: ((chunk: Uint8Array) => void | Promise<void>) | null = null
  let closeListener: (() => void) | null = null
  let closed = false
  const pending: Uint8Array[] = []

  const notifyClose = () => {
    if (closed) return
    closed = true
    closeListener?.()
  }

  const close = async () => {
    notifyClose()
    await Effect.runPromise(Scope.close(scope, Exit.void)).catch(() => undefined)
  }

  const deliverChunk = (chunk: string | Uint8Array) => {
    if (closed) return Promise.resolve()
    const bytes = typeof chunk === 'string' ? new TextEncoder().encode(chunk) : chunk
    if (dataListener !== null) return Promise.resolve(dataListener(bytes))
    pending.push(bytes)
    return Promise.resolve()
  }

  const opening = Effect.gen(function* () {
    const socket = yield* NodeSocket.makeNet({
      host: target.host,
      port: target.port,
      openTimeout: CONNECT_TIMEOUT_MS,
    })
    const reader = yield* socket.reader
    const writer = yield* socket.writer
    const pump = Effect.forever(
      Effect.flatMap(reader.pull, (chunks) =>
        Effect.promise(() =>
          chunks.reduce<Promise<void>>(
            (chain, chunk) => chain.then(() => deliverChunk(chunk)),
            Promise.resolve(),
          ),
        ),
      ),
    ).pipe(
      Effect.catch(() => Effect.void),
      Effect.ensuring(Effect.sync(notifyClose)),
    )
    yield* Effect.forkIn(pump, scope)
    return writer
  }).pipe(Scope.provide(scope))

  let writer: Socket.Writer
  try {
    writer = await Effect.runPromise(opening)
  } catch (error) {
    await Effect.runPromise(Scope.close(scope, Exit.void)).catch(() => undefined)
    throw error
  }

  const tunnel: ProxyTunnel = {
    write: async (chunk) => {
      if (closed) return
      await Effect.runPromise(writer.write(chunk))
    },
    onData: (listener) => {
      dataListener = listener
      const queued = pending.splice(0)
      if (queued.length === 0) return
      void queued
        .reduce<Promise<void>>(
          (chain, chunk) => chain.then(() => (closed ? undefined : listener(chunk))),
          Promise.resolve(),
        )
        .catch(() => {
          void close()
        })
    },
    onClose: (listener) => {
      closeListener = listener
      if (closed) listener()
    },
    close,
  }
  return tunnel
}

function writeWithBackpressure(socket: ProxyClientSocket, chunk: Uint8Array) {
  if (socket.destroyed) return Promise.resolve()
  if (socket.write(chunk)) return Promise.resolve()
  return new Promise<void>((resolve) => {
    const done = () => {
      socket.off('drain', done)
      socket.off('close', done)
      socket.off('error', done)
      resolve()
    }
    socket.once('drain', done)
    socket.once('close', done)
    socket.once('error', done)
  })
}

export function pipeTunnel(
  clientSocket: ProxyClientSocket,
  upstream: ProxyTunnel,
  head: Uint8Array,
  release: () => void,
) {
  let finished = false
  const shutdown = () => {
    if (finished) return
    finished = true
    release()
    if (!clientSocket.destroyed) clientSocket.destroy()
    void upstream.close()
  }

  clientSocket.on('error', shutdown)
  clientSocket.on('close', shutdown)
  clientSocket.on('end', shutdown)
  upstream.onClose(shutdown)
  upstream.onData((chunk) => writeWithBackpressure(clientSocket, chunk))

  let writeChain = head.byteLength > 0 ? upstream.write(head).catch(shutdown) : Promise.resolve()
  clientSocket.on('data', (chunk) => {
    clientSocket.pause()
    writeChain = writeChain
      .then(() => upstream.write(chunk))
      .then(() => {
        if (!finished && !clientSocket.destroyed) clientSocket.resume()
      })
      .catch(shutdown)
  })
}
