import type { LocalSessionOutboundSendOptions } from './local-session-outbound-writer'

/**
 * Machine answers and stream frames one connection hands its writer at once. The writer closes a
 * connection with too many frames waiting (16 by default), and many lanes can finish together.
 */
export const MAX_MACHINE_FRAMES_IN_WRITER = 8

type OutboxSend = (value: unknown, options?: LocalSessionOutboundSendOptions) => Promise<void>

/** The outbox was over its bound, so the client is not reading; the connection is closing. */
export class LocalSessionMachineOutboxOverflowError extends Error {
  constructor() {
    super('The Local Session client is not reading its machine frames.')
    this.name = 'LocalSessionMachineOutboxOverflowError'
  }
}

/**
 * Hands a connection's machine frames to its writer in the order they were given, at most a few
 * at a time. Frames past that wait here. The lanes and the stream credit bound how many can wait,
 * so going over `maxWaiting` means the client stopped reading: the outbox then calls `overflow`,
 * which closes the connection, as the writer's own pending-frame bound does.
 */
export class LocalSessionMachineOutbox {
  private inWriter = 0
  private readonly waiting: (() => void)[] = []

  private readonly send: OutboxSend
  private readonly maxWaiting: number
  private readonly overflow: () => void

  constructor(input: {
    readonly send: OutboxSend
    readonly maxWaiting: number
    readonly overflow: () => void
  }) {
    this.send = input.send
    this.maxWaiting = input.maxWaiting
    this.overflow = input.overflow
  }

  /** Frames waiting for a writer slot. */
  get waitingCount() {
    return this.waiting.length
  }

  async write(value: unknown, options?: LocalSessionOutboundSendOptions) {
    if (this.inWriter < MAX_MACHINE_FRAMES_IN_WRITER && this.waiting.length === 0) {
      this.inWriter += 1
    } else {
      if (this.waiting.length >= this.maxWaiting) {
        this.overflow()
        throw new LocalSessionMachineOutboxOverflowError()
      }
      // The slot is handed over by the frame that frees it, so no later write can take it first.
      await new Promise<void>((resolve) => this.waiting.push(resolve))
    }
    try {
      await this.send(value, options)
    } finally {
      const next = this.waiting.shift()
      if (next) next()
      else this.inWriter -= 1
    }
  }
}
