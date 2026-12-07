import { randomUUID } from 'node:crypto'
import type { Socket } from 'node:net'
import { decodeUnknownOrThrow, Schema } from '@shared/schema'
import {
  localSessionMachineResultSchema,
  localSessionStreamFrameHeaderSchema,
  localSessionStreamFrameSchema,
} from '@shared/schemas/local-session-machine'
import {
  LOCAL_SESSION_CURRENT_REVISION,
  type MachineStreamKind,
} from '@shared/types/local-session-protocol'
import type { MachineStreamOwnerAck } from '../application/host-machine-connection'
import { createLogger } from '../logger'
import {
  encodeGuiMachineRequest,
  GuiMachineConnectionLostError,
  GuiMachineConnectionUnavailableError,
} from './gui-machine-request'
import {
  LOCAL_SESSION_DEFAULT_CLIENT_TIMEOUT_MS,
  type LocalSessionFrameReader,
  openLocalSessionConnection,
  writeLocalSessionFrame,
} from './local-session-client-connection'
import { localSessionClientProtocolError } from './local-session-client-protocol-error'
import { type LocalSessionHostPaths, refreshLocalSessionHostEndpoint } from './local-session-paths'
import {
  REMOTE_HEALTHY_SUBSCRIPTION_MS,
  remoteRecoveryDelay,
} from './session-host-renderer-recovery'

const logger = createLogger('session-host/machine-connection')

export interface GuiMachineConnectionDependencies {
  readonly open: typeof openLocalSessionConnection
  readonly refreshPaths: (paths: LocalSessionHostPaths) => Promise<LocalSessionHostPaths>
  readonly wait: (milliseconds: number, signal: AbortSignal) => Promise<void>
  /** How long a request waits for a connection before it fails. */
  readonly connectTimeoutMs?: number
  readonly now?: () => number
}

interface PendingRequest {
  readonly channel: string
  readonly resolve: (value: unknown) => void
  readonly reject: (error: Error) => void
}

const responseFrameSchema = Schema.Struct({
  kind: Schema.Literals(['response', 'error']),
  requestId: Schema.String,
  payload: Schema.optionalKey(Schema.Unknown),
})

/** Where a machine connection hands what arrives on it. */
export interface GuiMachineConnectionHooks {
  readonly onStream: (kind: MachineStreamKind, streamId: string, event: unknown) => void
  /** The connection is up, the first time or again after it was down. */
  readonly onConnected: () => void
}

function waitFor(milliseconds: number, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer)
      signal.removeEventListener('abort', done)
      resolve()
    }
    const timer = setTimeout(done, milliseconds)
    signal.addEventListener('abort', done, { once: true })
  })
}

const defaultDependencies: GuiMachineConnectionDependencies = {
  open: openLocalSessionConnection,
  refreshPaths: refreshLocalSessionHostEndpoint,
  wait: waitFor,
}

/**
 * The desktop app's one persistent connection to its Session Host for machine work (revision 34,
 * ADR 0079), apart from the event stream and the per-call Host UI connections. It opens on first
 * use, rereads the endpoint before every attach (a Windows Host rotates its pipe name), and
 * reconnects with the event stream's backoff until the window detaches. A request that waits for
 * the connection ends the backoff's sleep.
 */
export class GuiMachineConnection {
  private socket: Socket | null = null
  private readonly pending = new Map<string, PendingRequest>()
  private readonly connectedWaiters = new Set<() => void>()
  private readonly credit = new Map<string, number>()
  private creditFlushScheduled = false
  private readonly stopped = new AbortController()
  private sleep: AbortController | null = null
  private loop: Promise<void> | null = null
  private paths: LocalSessionHostPaths
  /** Whether the current connection answered a request, which proves it healthy. */
  private answered = false

  private readonly clientVersion: string
  private readonly hooks: GuiMachineConnectionHooks
  private readonly dependencies: GuiMachineConnectionDependencies
  private readonly now: () => number

  constructor(
    client: { readonly paths: LocalSessionHostPaths; readonly clientVersion: string },
    hooks: GuiMachineConnectionHooks,
    dependencies: GuiMachineConnectionDependencies = defaultDependencies,
  ) {
    this.paths = client.paths
    this.clientVersion = client.clientVersion
    this.hooks = hooks
    this.dependencies = dependencies
    this.now = dependencies.now ?? Date.now
  }

  /** Sends a `machine` frame on `laneKey` and resolves with the Host's answer. */
  async request(channel: string, laneKey: string, args: readonly unknown[]) {
    const frame = {
      kind: 'machine' as const,
      requestId: randomUUID(),
      ...encodeGuiMachineRequest(channel, laneKey, args),
    }
    const socket = await this.connected(channel)
    const answer = new Promise<unknown>((resolve, reject) => {
      this.pending.set(frame.requestId, { channel, resolve, reject })
    })
    // The connection can drop while the frame is written; the caller reads that from `answer`.
    answer.catch(() => undefined)
    try {
      await writeLocalSessionFrame(socket, frame)
    } catch {
      this.settle(frame.requestId)?.reject(new GuiMachineConnectionLostError(channel))
    }
    return answer
  }

  /** Sends a stream owner's acknowledgement, such as terminal output written; dropped offline. */
  acknowledge(streamId: string, ack: MachineStreamOwnerAck) {
    const socket = this.socket
    if (!socket) return
    writeLocalSessionFrame(socket, { kind: 'stream-ack', streamId, ack }).catch(() => undefined)
  }

  /** Stops for good: pending requests fail and no reconnect follows. */
  close() {
    this.stopped.abort()
    this.socket?.destroy()
    for (const notify of this.connectedWaiters) notify()
    this.connectedWaiters.clear()
  }

  private async connected(channel: string) {
    if (this.stopped.signal.aborted) throw new GuiMachineConnectionUnavailableError(channel)
    this.loop ??= this.run()
    if (this.socket) return this.socket
    // The loop may be sleeping off failed attempts; a request waiting for it tries now.
    this.sleep?.abort()
    const timeoutMs = this.dependencies.connectTimeoutMs ?? LOCAL_SESSION_DEFAULT_CLIENT_TIMEOUT_MS
    await new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer)
        this.connectedWaiters.delete(done)
        resolve()
      }
      const timer = setTimeout(done, timeoutMs)
      this.connectedWaiters.add(done)
    })
    if (!this.socket || this.stopped.signal.aborted) {
      throw new GuiMachineConnectionUnavailableError(channel)
    }
    return this.socket
  }

  private async run() {
    let attempt = 0
    let lastError: unknown
    while (!this.stopped.signal.aborted) {
      let connectedAt: number | undefined
      try {
        this.paths = await this.dependencies.refreshPaths(this.paths)
        const { socket, reader } = await this.dependencies.open({
          paths: this.paths,
          clientKind: 'gui',
          clientVersion: this.clientVersion,
          supportedRevisions: [LOCAL_SESSION_CURRENT_REVISION],
          signal: this.stopped.signal,
        })
        connectedAt = this.now()
        this.attach(socket)
        await this.readUntilClosed(reader)
      } catch (error) {
        lastError = error
      } finally {
        this.detach()
      }
      if (this.stopped.signal.aborted) break
      // Only a connection that stayed up, or answered, ends a run of failures.
      if (
        connectedAt !== undefined &&
        (this.answered || this.now() - connectedAt >= REMOTE_HEALTHY_SUBSCRIPTION_MS)
      ) {
        attempt = 0
      }
      attempt += 1
      this.logDown(attempt, lastError)
      await this.sleepBeforeRetry(remoteRecoveryDelay(attempt, lastError))
    }
  }

  private logDown(attempt: number, error: unknown) {
    if (attempt !== 1 && !Number.isInteger(Math.log2(attempt))) return
    logger.warn('The Session Host machine connection is down; reconnecting.', {
      attempt,
      error: error instanceof Error ? error.message : String(error),
    })
  }

  private async sleepBeforeRetry(milliseconds: number) {
    const sleep = new AbortController()
    this.sleep = sleep
    try {
      await this.dependencies.wait(
        milliseconds,
        AbortSignal.any([this.stopped.signal, sleep.signal]),
      )
    } finally {
      this.sleep = null
    }
  }

  private attach(socket: Socket) {
    if (this.stopped.signal.aborted) {
      socket.destroy()
      return
    }
    this.socket = socket
    this.answered = false
    for (const notify of [...this.connectedWaiters]) notify()
    this.hooks.onConnected()
  }

  private detach() {
    this.socket?.destroy()
    this.socket = null
    this.credit.clear()
    for (const [requestId, request] of [...this.pending]) {
      this.pending.delete(requestId)
      request.reject(new GuiMachineConnectionLostError(request.channel))
    }
  }

  private async readUntilClosed(reader: LocalSessionFrameReader) {
    while (!this.stopped.signal.aborted) this.handleFrame(await reader.next())
  }

  private handleFrame(value: unknown) {
    if (Schema.is(localSessionStreamFrameHeaderSchema)(value)) {
      if (Schema.is(localSessionStreamFrameSchema)(value)) {
        this.hooks.onStream(value.data.kind, value.streamId, value.data.event)
      } else {
        logger.warn('Dropped a machine stream frame this app cannot read')
      }
      // Read is read: the Host gets its credit back either way.
      this.returnCredit(value.streamId, value.seq)
      return
    }
    if (!Schema.is(responseFrameSchema)(value)) {
      logger.warn('Dropped a machine connection frame this app cannot read')
      return
    }
    const request = this.settle(value.requestId)
    if (!request) return
    this.answered = true
    if (value.kind === 'error') {
      request.reject(
        localSessionClientProtocolError(
          value,
          `The Session Host could not answer "${request.channel}".`,
        ),
      )
      return
    }
    try {
      const { result } = decodeUnknownOrThrow(localSessionMachineResultSchema, value.payload)
      request.resolve(result.kind === 'undefined' ? undefined : result.value)
    } catch (error) {
      request.reject(error instanceof Error ? error : new Error(String(error)))
    }
  }

  private settle(requestId: string) {
    const request = this.pending.get(requestId)
    this.pending.delete(requestId)
    return request
  }

  /** Acknowledges what was read, once per stream per turn, so the Host may send more. */
  private returnCredit(streamId: string, seq: number) {
    this.credit.set(streamId, seq)
    if (this.creditFlushScheduled) return
    this.creditFlushScheduled = true
    setImmediate(() => {
      this.creditFlushScheduled = false
      const socket = this.socket
      if (!socket) return
      for (const [creditStreamId, through] of this.credit) {
        writeLocalSessionFrame(socket, {
          kind: 'stream-ack',
          streamId: creditStreamId,
          ack: { kind: 'received', through },
        }).catch(() => undefined)
      }
      this.credit.clear()
    })
  }
}
