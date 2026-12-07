/** Lanes one connection may have running or queued at once. */
export const MAX_MACHINE_LANES_PER_CONNECTION = 256
/** Frames that may wait behind the running one on a single lane. */
export const MAX_QUEUED_MACHINE_FRAMES_PER_LANE = 64

export interface MachineLaneFrame {
  readonly laneKey: string
}

/**
 * Runs a connection's `machine` frames outside its read loop (revision 34, ADR 0079). Frames with
 * the same lane key run one after another in arrival order, such as the keystrokes of one
 * terminal; different lanes run side by side, so a slow close on one terminal never holds the
 * keystrokes of another. A frame over the bounds is refused, and the connection stays open.
 */
export class LocalSessionMachineLanes<Frame extends MachineLaneFrame> {
  private readonly lanes = new Map<string, Frame[]>()
  private closed = false

  private readonly run: (frame: Frame) => Promise<void>
  private readonly refuse: (frame: Frame) => void
  private readonly maxLanes: number
  private readonly maxQueuedPerLane: number

  constructor(input: {
    readonly run: (frame: Frame) => Promise<void>
    /** Answers a frame the bounds turned away; it never runs. */
    readonly refuse: (frame: Frame) => void
    readonly maxLanes?: number
    readonly maxQueuedPerLane?: number
  }) {
    this.run = input.run
    this.refuse = input.refuse
    this.maxLanes = input.maxLanes ?? MAX_MACHINE_LANES_PER_CONNECTION
    this.maxQueuedPerLane = input.maxQueuedPerLane ?? MAX_QUEUED_MACHINE_FRAMES_PER_LANE
  }

  /** Lanes with a frame running. */
  get activeLaneCount() {
    return this.lanes.size
  }

  /** Queues `frame` on its lane and returns at once; the caller keeps reading. */
  admit(frame: Frame) {
    if (this.closed) return
    const queue = this.lanes.get(frame.laneKey)
    if (queue) {
      if (queue.length >= this.maxQueuedPerLane) this.refuse(frame)
      else queue.push(frame)
      return
    }
    if (this.lanes.size >= this.maxLanes) {
      this.refuse(frame)
      return
    }
    this.lanes.set(frame.laneKey, [])
    void this.drain(frame)
  }

  /** Drops queued frames; frames already running end through their own cancellation. */
  close() {
    this.closed = true
    this.lanes.clear()
  }

  private async drain(first: Frame) {
    let frame: Frame | undefined = first
    while (frame !== undefined) {
      await this.run(frame).catch(() => undefined)
      frame = this.lanes.get(first.laneKey)?.shift()
    }
    if (!this.closed) this.lanes.delete(first.laneKey)
  }
}
