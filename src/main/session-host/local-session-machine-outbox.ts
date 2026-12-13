import { DEFAULT_OUTBOUND_CAPACITY_WAIT_MS } from './local-session-outbound-budget'
import type { LocalSessionOutboundSendOptions } from './local-session-outbound-writer'
import type { SerializedLocalSessionFrame } from './local-session-serialized-frame'

/**
 * Machine answers and stream frames one connection hands its writer at once. The writer closes a
 * connection with too many frames waiting (16 by default), and many lanes can finish together.
 */
export const MAX_MACHINE_FRAMES_IN_WRITER = 8
/**
 * Unwritten machine bytes one connection may hold whatever it reads. It matches the Host-wide
 * outbound budget: no one connection holds more unwritten answers than every client together
 * may hold unread.
 */
export const MAX_MACHINE_OUTBOX_BYTES = 256 * 1024 * 1024
/**
 * Unwritten machine bytes past which a connection that finished no write for `stallMs` is closed.
 * A client that reads keeps writes moving, so a burst of large answers does not close it.
 */
export const STALLED_MACHINE_OUTBOX_BYTES = 32 * 1024 * 1024

type OutboxSend = (value: unknown, options?: LocalSessionOutboundSendOptions) => Promise<void>

/** The outbox was over a bound, so the client is not reading; the connection is closing. */
export class LocalSessionMachineOutboxOverflowError extends Error {
  constructor() {
    super('The Local Session client is not reading its machine frames.')
    this.name = 'LocalSessionMachineOutboxOverflowError'
  }
}

export interface LocalSessionMachineOutboxInput {
  readonly send: OutboxSend
  /** Frames that may wait for a writer slot. */
  readonly maxWaiting: number
  /** Closes the connection. */
  readonly overflow: () => void
  readonly maxBytes?: number
  readonly stalledBytes?: number
  /** How long without a finished write makes a connection over `stalledBytes` stalled. */
  readonly stallMs?: number
  readonly now?: () => number
}

/**
 * Hands a connection's machine frames to its writer in the order they were given, at most a few
 * at a time. Frames past that wait here, and every frame counts its serialized size from `write`
 * until its write ends. Going over a bound means the client stopped reading: the outbox then calls
 * `overflow`, which closes the connection, as the writer's own pending-frame bound does. The
 * bounds are the waiting frames and `maxBytes` at each write, and `stalledBytes` held while no
 * write ended for `stallMs`, which a timer checks. One frame of any size goes when nothing else
 * is held.
 */
export class LocalSessionMachineOutbox {
  private inWriter = 0
  /** Frames waiting for a slot; each starts its own send when a finishing frame hands it one. */
  private readonly waiting: (() => void)[] = []
  private heldBytes = 0
  private heldFrames = 0
  private progressAt = 0
  private overflowed = false
  private stallTimer: ReturnType<typeof setTimeout> | undefined

  private readonly send: OutboxSend
  private readonly maxWaiting: number
  private readonly overflow: () => void
  private readonly maxBytes: number
  private readonly stalledBytes: number
  private readonly stallMs: number
  private readonly now: () => number

  constructor(input: LocalSessionMachineOutboxInput) {
    this.send = input.send
    this.maxWaiting = input.maxWaiting
    this.overflow = input.overflow
    this.maxBytes = input.maxBytes ?? MAX_MACHINE_OUTBOX_BYTES
    this.stalledBytes = input.stalledBytes ?? STALLED_MACHINE_OUTBOX_BYTES
    this.stallMs = input.stallMs ?? DEFAULT_OUTBOUND_CAPACITY_WAIT_MS
    this.now = input.now ?? (() => performance.now())
  }

  /** Frames waiting for a writer slot. */
  get waitingCount() {
    return this.waiting.length
  }

  /** Serialized bytes given and not yet written. */
  get pendingBytes() {
    return this.heldBytes
  }

  write(frame: SerializedLocalSessionFrame, options?: LocalSessionOutboundSendOptions) {
    const bytes = frame.json.length
    if (this.overflowed || this.overBound(bytes)) {
      this.fail()
      return Promise.reject(new LocalSessionMachineOutboxOverflowError())
    }
    if (this.heldFrames === 0) this.progressAt = this.now()
    this.heldFrames += 1
    this.heldBytes += bytes
    this.watchStall()
    return new Promise<void>((resolve, reject) => {
      // Started in the same turn a slot frees, so no later write can reach the writer first.
      const start = () => {
        let sent: Promise<void>
        try {
          sent = this.send(frame, options)
        } catch (error) {
          sent = Promise.reject(error)
        }
        sent.then(resolve, reject).finally(() => this.finished(bytes))
      }
      if (this.inWriter < MAX_MACHINE_FRAMES_IN_WRITER && this.waiting.length === 0) {
        this.inWriter += 1
        start()
      } else {
        this.waiting.push(start)
      }
    })
  }

  /** Stops the stall timer; the connection closed. */
  close() {
    this.overflowed = true
    clearTimeout(this.stallTimer)
    this.stallTimer = undefined
  }

  private overBound(bytes: number) {
    if (this.waiting.length >= this.maxWaiting) return true
    return this.heldFrames > 0 && this.heldBytes + bytes > this.maxBytes
  }

  private fail() {
    if (this.overflowed) return
    this.overflowed = true
    clearTimeout(this.stallTimer)
    this.overflow()
  }

  /** While over `stalledBytes`, closes the connection once no write ended for `stallMs`. */
  private watchStall() {
    if (this.stallTimer !== undefined || this.heldBytes <= this.stalledBytes) return
    const delay = Math.max(0, this.progressAt + this.stallMs - this.now())
    this.stallTimer = setTimeout(() => {
      this.stallTimer = undefined
      if (this.overflowed || this.heldBytes <= this.stalledBytes) return
      if (this.now() - this.progressAt >= this.stallMs) this.fail()
      else this.watchStall()
    }, delay)
    this.stallTimer.unref?.()
  }

  private finished(bytes: number) {
    this.heldFrames -= 1
    this.heldBytes -= bytes
    this.progressAt = this.now()
    const next = this.waiting.shift()
    if (next) next()
    else this.inWriter -= 1
  }
}
