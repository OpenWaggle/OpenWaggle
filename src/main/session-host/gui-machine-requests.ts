import {
  MAX_MACHINE_BYTES_PER_CONNECTION,
  MAX_MACHINE_FRAMES_PER_CONNECTION,
  MAX_MACHINE_LANES_PER_CONNECTION,
  MAX_QUEUED_MACHINE_FRAMES_PER_LANE,
} from './local-session-machine-lanes'
import type { SerializedLocalSessionFrame } from './local-session-serialized-frame'

/** One machine request of the window, from the call until the Host answers it. */
export interface GuiMachineOutgoing {
  readonly requestId: string
  readonly channel: string
  readonly laneKey: string
  readonly frame: SerializedLocalSessionFrame
  /** Never less than what the Host counts for the frame. */
  readonly bytes: number
  readonly resolve: (value: unknown) => void
  readonly reject: (error: Error) => void
}

export interface GuiMachineRequestLimits {
  readonly lanes: number
  readonly perLane: number
  readonly frames: number
  readonly bytes: number
}

/**
 * The Host's bounds, seen from the client. The client counts a request from sending it until it
 * reads the answer, which spans the Host's count from reading it until writing the answer, so a
 * client inside these never meets `machine_lane_backpressure`.
 */
const HOST_LIMITS: GuiMachineRequestLimits = {
  lanes: MAX_MACHINE_LANES_PER_CONNECTION,
  // The Host takes one running frame and this many queued; the client stays one under.
  perLane: MAX_QUEUED_MACHINE_FRAMES_PER_LANE,
  frames: MAX_MACHINE_FRAMES_PER_CONNECTION,
  bytes: MAX_MACHINE_BYTES_PER_CONNECTION,
}

/**
 * The machine requests of one connection. A request goes out at once while the Host's bounds
 * leave room for it, else it waits here behind the earlier requests of its lane, so a lane keeps
 * its order and the Host never refuses one for backpressure. An answer makes room.
 */
export class GuiMachineRequests {
  private readonly held = new Map<string, GuiMachineOutgoing[]>()
  private readonly sent = new Map<string, GuiMachineOutgoing>()
  private readonly sentPerLane = new Map<string, number>()
  private sentBytes = 0

  private readonly transmit: (request: GuiMachineOutgoing) => void
  private readonly limits: GuiMachineRequestLimits

  constructor(
    transmit: (request: GuiMachineOutgoing) => void,
    limits: GuiMachineRequestLimits = HOST_LIMITS,
  ) {
    this.transmit = transmit
    this.limits = limits
  }

  /** Requests sent and not answered, and requests waiting for room. */
  get counts() {
    let held = 0
    for (const queue of this.held.values()) held += queue.length
    return { sent: this.sent.size, held }
  }

  submit(request: GuiMachineOutgoing) {
    const queue = this.held.get(request.laneKey)
    if (queue) {
      queue.push(request)
      return
    }
    if (this.fits(request)) this.send(request)
    else this.held.set(request.laneKey, [request])
  }

  /** The Host answered `requestId`: it leaves the count, and waiting requests that fit go. */
  settle(requestId: string) {
    const request = this.sent.get(requestId)
    if (!request) return undefined
    this.sent.delete(requestId)
    this.sentBytes -= request.bytes
    const onLane = (this.sentPerLane.get(request.laneKey) ?? 1) - 1
    if (onLane === 0) this.sentPerLane.delete(request.laneKey)
    else this.sentPerLane.set(request.laneKey, onLane)
    this.pump()
    return request
  }

  /** Takes back a request that was not sent; false once it was, as the Host still counts it. */
  withdraw(request: GuiMachineOutgoing) {
    const queue = this.held.get(request.laneKey)
    const index = queue?.indexOf(request) ?? -1
    if (!queue || index < 0) return false
    queue.splice(index, 1)
    if (queue.length === 0) this.held.delete(request.laneKey)
    this.pump()
    return true
  }

  /** The connection is gone: returns the requests sent on it and those never sent. */
  drop() {
    const sent = [...this.sent.values()]
    const held = [...this.held.values()].flat()
    this.sent.clear()
    this.held.clear()
    this.sentPerLane.clear()
    this.sentBytes = 0
    return { sent, held }
  }

  private fits(request: GuiMachineOutgoing) {
    const onLane = this.sentPerLane.get(request.laneKey) ?? 0
    if (onLane === 0 && this.sentPerLane.size >= this.limits.lanes) return false
    if (onLane >= this.limits.perLane || this.sent.size >= this.limits.frames) return false
    // One request larger than the byte bound goes when nothing else is out, as the Host runs it.
    return this.sentBytes === 0 || this.sentBytes + request.bytes <= this.limits.bytes
  }

  private send(request: GuiMachineOutgoing) {
    this.sent.set(request.requestId, request)
    this.sentBytes += request.bytes
    this.sentPerLane.set(request.laneKey, (this.sentPerLane.get(request.laneKey) ?? 0) + 1)
    this.transmit(request)
  }

  /** Sends the waiting requests that now fit, oldest lane first, each lane in order. */
  private pump() {
    for (const [laneKey, queue] of this.held) {
      let next = queue[0]
      while (next !== undefined && this.fits(next)) {
        queue.shift()
        this.send(next)
        next = queue[0]
      }
      if (queue.length === 0) this.held.delete(laneKey)
    }
  }
}
