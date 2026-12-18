import type { LocalSessionClientSocket } from './local-session-client-socket'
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
  GuiMachineRequestAbortedError,
  type GuiMachineRequestOptions,
  guiMachineRequestSignal,
} from './gui-machine-request'
import { type GuiMachineOutgoing, GuiMachineRequests } from './gui-machine-requests'
import { GuiMachineRetrySleep } from './gui-machine-retry-sleep'
import { GuiMachineStreamCredit } from './gui-machine-stream-credit'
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
  /** A monotonic clock in milliseconds. */
  readonly now?: () => number
}

const responseFrameSchema = Schema.Struct({
  kind: Schema.Literals(['response', 'error']),
  requestId: Schema.String,
  payload: Schema.optionalKey(Schema.Unknown),
})

/** Where a machine connection hands what arrives on it. */
export interface GuiMachineConnectionHooks {
  /** A stream frame of a known kind; the event is checked against the kind's schema later. */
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
 * The desktop app's one persistent connection to its Session Host for machine work (revision 35,
 * ADR 0079), apart from the event stream and the per-call Host UI connections. It opens on first
 * use, rereads the endpoint before every attach (a Windows Host rotates its pipe name), and
 * reconnects with the event stream's backoff until the window detaches. A request that waits for
 * the connection shortens the backoff's sleep to its base delay. Requests past the Host's bounds
 * wait here (`GuiMachineRequests`).
 */
export class GuiMachineConnection {
  private socket: LocalSessionClientSocket | null = null
  private readonly requests = new GuiMachineRequests((request) => this.transmit(request))
  private readonly connectedWaiters = new Set<() => void>()
  private readonly credit = new GuiMachineStreamCredit(() => this.socket)
  private readonly stopped = new AbortController()
  private readonly retrySleep: GuiMachineRetrySleep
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
    this.now = dependencies.now ?? (() => performance.now())
    this.retrySleep = new GuiMachineRetrySleep(dependencies.wait, this.now)
  }

  /**
   * Sends a `machine` frame on `laneKey` and resolves with the Host's answer. The signal or the
   * timeout ends the wait with `GuiMachineRequestAbortedError`, which says whether it was sent.
   */
  async request(
    channel: string,
    laneKey: string,
    args: readonly unknown[],
    options: GuiMachineRequestOptions = {},
  ) {
    const encoded = encodeGuiMachineRequest(channel, laneKey, args)
    const signal = guiMachineRequestSignal(options)
    await this.connected(channel, signal)
    return new Promise<unknown>((resolve, reject) => {
      // The connection can drop in the turn between connecting and here.
      if (!this.socket) {
        reject(new GuiMachineConnectionUnavailableError(channel))
        return
      }
      const abort = () => {
        const sent = !this.requests.withdraw(request)
        reject(new GuiMachineRequestAbortedError(channel, sent, signal?.reason))
      }
      const request: GuiMachineOutgoing = {
        ...encoded,
        resolve: (value) => {
          signal?.removeEventListener('abort', abort)
          resolve(value)
        },
        reject: (error) => {
          signal?.removeEventListener('abort', abort)
          reject(error)
        },
      }
      signal?.addEventListener('abort', abort, { once: true })
      this.requests.submit(request)
    })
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

  private async connected(channel: string, signal: AbortSignal | undefined) {
    if (signal?.aborted) throw new GuiMachineRequestAbortedError(channel, false, signal.reason)
    if (this.stopped.signal.aborted) throw new GuiMachineConnectionUnavailableError(channel)
    this.loop ??= this.run()
    if (this.socket) return
    this.retrySleep.hurry()
    const timeoutMs = this.dependencies.connectTimeoutMs ?? LOCAL_SESSION_DEFAULT_CLIENT_TIMEOUT_MS
    await new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer)
        this.connectedWaiters.delete(done)
        signal?.removeEventListener('abort', done)
        resolve()
      }
      const timer = setTimeout(done, timeoutMs)
      this.connectedWaiters.add(done)
      signal?.addEventListener('abort', done, { once: true })
    })
    if (signal?.aborted) throw new GuiMachineRequestAbortedError(channel, false, signal.reason)
    if (!this.socket || this.stopped.signal.aborted) {
      throw new GuiMachineConnectionUnavailableError(channel)
    }
  }

  private transmit(request: GuiMachineOutgoing) {
    const socket = this.socket
    if (!socket) return
    // A failed write means the socket is going; its close fails the request as "may have run".
    writeLocalSessionFrame(socket, request.frame).catch(() => socket.destroy())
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
      await this.retrySleep.sleep(remoteRecoveryDelay(attempt, lastError), {
        lastError,
        hurried: this.connectedWaiters.size > 0,
        stopped: this.stopped.signal,
      })
    }
  }

  private logDown(attempt: number, error: unknown) {
    if (attempt !== 1 && !Number.isInteger(Math.log2(attempt))) return
    logger.warn('The Session Host machine connection is down; reconnecting.', {
      attempt,
      error: error instanceof Error ? error.message : String(error),
    })
  }

  private attach(socket: LocalSessionClientSocket) {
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
    const { sent, held } = this.requests.drop()
    for (const request of sent) request.reject(new GuiMachineConnectionLostError(request.channel))
    for (const request of held) {
      request.reject(new GuiMachineConnectionUnavailableError(request.channel))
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
      this.credit.read(value.streamId, value.seq)
      return
    }
    if (!Schema.is(responseFrameSchema)(value)) {
      logger.warn('Dropped a machine connection frame this app cannot read')
      return
    }
    const request = this.requests.settle(value.requestId)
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
}
