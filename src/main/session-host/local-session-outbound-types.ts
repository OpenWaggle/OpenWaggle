export class LocalSessionOutboundCapacityError extends Error {
  constructor() {
    super('The Local Session Host outbound byte budget was reached.')
  }
}

export interface LocalSessionOutboundLease {
  readonly payload: Buffer
  /** Records that the client read part of the frame, so it does not count as stopped. */
  readonly touch: () => void
  readonly release: () => void
  /** How long the frame waited for turn and outbound room before encoding. */
  readonly capacityWaitMs: number
  /** How long encoding the payload to JSON/UTF-8 bytes took. */
  readonly encodeMs: number
}

export interface LocalSessionOutboundByteBudgetOptions {
  readonly capacityWaitMs?: number
  readonly evictionReleaseWaitMs?: number
  /** The wall-clock limit on one wait; `MAX_OUTBOUND_CAPACITY_WAIT_MS` unless a test sets it. */
  readonly maxWaitMs?: number
  /** A monotonic wall clock in milliseconds; stalls are measured against it. */
  readonly now?: () => number
}

export interface LocalSessionOutboundEncodeOptions {
  /**
   * The most bytes the frame may encode to, such as a handshake frame's. A bounded frame that
   * fits is encoded at once, ahead of frames waiting for room, since it reserves only that much.
   */
  readonly maxBytes?: number
}
