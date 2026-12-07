import { createLogger } from '../logger'

const logger = createLogger('session-host/machine-lanes')

/** Lanes one connection may have running or queued at once. */
export const MAX_MACHINE_LANES_PER_CONNECTION = 256
/** Frames that may wait behind the running one on a single lane. */
export const MAX_QUEUED_MACHINE_FRAMES_PER_LANE = 64
/** Frames one connection may have running or queued, answers not yet written included. */
export const MAX_MACHINE_FRAMES_PER_CONNECTION = 1024
/**
 * Bytes of decoded frames one connection may hold, from the read until the answer is written.
 * Without it a client that sends and never reads would grow the Host's memory without limit.
 */
export const MAX_MACHINE_BYTES_PER_CONNECTION = 16 * 1024 * 1024

export interface MachineLaneFrame {
  readonly laneKey: string
}

interface QueuedFrame<Frame> {
  readonly frame: Frame
  readonly bytes: number
}

/**
 * Runs a connection's `machine` frames outside its read loop (revision 34, ADR 0079). Frames with
 * the same lane key run one after another in arrival order, such as the keystrokes of one
 * terminal; different lanes run side by side, so a slow close on one terminal never holds the
 * keystrokes of another. A frame counts against the connection's bounds from its admission until
 * `run` settles, which includes writing its answer, so a client that does not read holds its own
 * frames instead of the Host's memory. A frame over a bound never runs; the caller answers it.
 */
export class LocalSessionMachineLanes<Frame extends MachineLaneFrame> {
  private readonly lanes = new Map<string, QueuedFrame<Frame>[]>()
  private frames = 0
  private bytes = 0
  private closed = false

  private readonly run: (frame: Frame) => Promise<void>
  private readonly maxLanes: number
  private readonly maxQueuedPerLane: number
  private readonly maxFrames: number
  private readonly maxBytes: number

  constructor(input: {
    readonly run: (frame: Frame) => Promise<void>
    readonly maxLanes?: number
    readonly maxQueuedPerLane?: number
    readonly maxFrames?: number
    readonly maxBytes?: number
  }) {
    this.run = input.run
    this.maxLanes = input.maxLanes ?? MAX_MACHINE_LANES_PER_CONNECTION
    this.maxQueuedPerLane = input.maxQueuedPerLane ?? MAX_QUEUED_MACHINE_FRAMES_PER_LANE
    this.maxFrames = input.maxFrames ?? MAX_MACHINE_FRAMES_PER_CONNECTION
    this.maxBytes = input.maxBytes ?? MAX_MACHINE_BYTES_PER_CONNECTION
  }

  /** Lanes with a frame running. */
  get activeLaneCount() {
    return this.lanes.size
  }

  /** Frames and decoded bytes admitted and not yet settled. */
  get usage() {
    return { frames: this.frames, bytes: this.bytes }
  }

  /**
   * Queues `frame` on its lane and returns at once, so the read loop goes on. `bytes` is the
   * frame's decoded size; one frame larger than the byte bound runs when nothing else is held.
   * The answer says whether it joined its lane, or which bound turned it away.
   */
  admit(frame: Frame, bytes: number) {
    if (this.closed) return 'connection-full'
    if (this.frames >= this.maxFrames || (this.bytes > 0 && this.bytes + bytes > this.maxBytes)) {
      return 'connection-full'
    }
    const queue = this.lanes.get(frame.laneKey)
    if (queue) {
      if (queue.length >= this.maxQueuedPerLane) return 'lane-full'
      this.hold(bytes)
      queue.push({ frame, bytes })
      return 'admitted'
    }
    if (this.lanes.size >= this.maxLanes) return 'lane-full'
    this.hold(bytes)
    this.lanes.set(frame.laneKey, [])
    void this.drain({ frame, bytes })
    return 'admitted'
  }

  /** Drops queued frames; frames already running end through their own cancellation. */
  close() {
    this.closed = true
    for (const queue of this.lanes.values()) {
      for (const queued of queue) this.release(queued.bytes)
    }
    this.lanes.clear()
  }

  private hold(bytes: number) {
    this.frames += 1
    this.bytes += bytes
  }

  private release(bytes: number) {
    this.frames -= 1
    this.bytes -= bytes
  }

  private async drain(first: QueuedFrame<Frame>) {
    const laneKey = first.frame.laneKey
    let next: QueuedFrame<Frame> | undefined = first
    while (next !== undefined) {
      try {
        await this.run(next.frame)
      } catch (error) {
        logger.warn('A machine frame failed outside its answer', {
          error: error instanceof Error ? error.message : String(error),
        })
      } finally {
        this.release(next.bytes)
      }
      next = this.lanes.get(laneKey)?.shift()
    }
    if (!this.closed) this.lanes.delete(laneKey)
  }
}
