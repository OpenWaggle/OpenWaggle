import type { LocalSessionSocket } from './local-session-socket'
import { createLogger } from '../logger'
import { MAX_PREAUTH_LOCAL_SESSION_FRAME_BYTES } from './local-session-framing'
import type { LocalSessionOutboundByteBudget } from './local-session-outbound-budget'
import { writeLocalSessionSocketFrame } from './local-session-server-frame'

const DEFAULT_MAX_PENDING_OUTBOUND_FRAMES_PER_CONNECTION = 16
const logger = createLogger('session-host/outbound')
export type LocalSessionSocketFrameWriter = typeof writeLocalSessionSocketFrame

export interface LocalSessionOutboundSendOptions {
  /** Bounds a small frame so it need not wait for room. */
  readonly maxBytes?: number
  /** Redacted static label (command name or event kind) for outbound diagnostics. */
  readonly label?: string
}

export class LocalSessionOutboundWriter {
  private writeTail = Promise.resolve()
  private pendingSends = 0
  private readonly maxPendingFrames: number

  private readonly socket: LocalSessionSocket
  private readonly budget: LocalSessionOutboundByteBudget
  private readonly signal: AbortSignal
  private readonly writeFrame: LocalSessionSocketFrameWriter
  /** Names the connection's caller in logs. */
  private readonly peer: (() => string | undefined) | undefined

  constructor(
    socket: LocalSessionSocket,
    budget: LocalSessionOutboundByteBudget,
    signal: AbortSignal,
    maxPendingFrames = DEFAULT_MAX_PENDING_OUTBOUND_FRAMES_PER_CONNECTION,
    writeFrame: LocalSessionSocketFrameWriter = writeLocalSessionSocketFrame,

    peer?: () => string | undefined,
  ) {
    this.socket = socket
    this.budget = budget
    this.signal = signal
    this.writeFrame = writeFrame
    this.peer = peer
    if (!Number.isSafeInteger(maxPendingFrames) || maxPendingFrames < 1) {
      throw new Error('Local Session pending outbound frame limit must be a positive safe integer.')
    }
    this.maxPendingFrames = maxPendingFrames
  }

  /**
   * Handshake and connection-error frames are small. Bounded, they are written while large answers
   * wait for room, so a full budget never stalls a handshake toward its deadline.
   */
  sendHandshakeFrame(value: unknown) {
    return this.send(value, { maxBytes: MAX_PREAUTH_LOCAL_SESSION_FRAME_BYTES, label: 'handshake' })
  }

  send(value: unknown, options: LocalSessionOutboundSendOptions = {}) {
    if (this.pendingSends >= this.maxPendingFrames) {
      if (!this.socket.destroyed) {
        logger.warn('Closing a Local Session connection: too many frames wait to be written.', {
          peer: this.peer?.(),
          pendingFrames: this.pendingSends,
        })
      }
      this.socket.destroy()
      return Promise.reject(
        new Error('Local Session client is not consuming outbound frames.'),
      ) satisfies Promise<void>
    }
    this.pendingSends += 1
    const operation = this.writeTail
      .then(() => {
        if (this.signal.aborted || this.socket.destroyed || !this.socket.writable) return
        return this.writeFrame({
          socket: this.socket,
          value,
          budget: this.budget,
          signal: this.signal,
          ...(this.peer === undefined ? {} : { peer: this.peer }),
          ...options,
        })
      })
      .finally(() => {
        this.pendingSends = Math.max(0, this.pendingSends - 1)
      })
    this.writeTail = operation.catch(() => undefined)
    return operation
  }
}
