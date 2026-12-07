import { randomUUID } from 'node:crypto'
import type { MachineStreamAck, MachineStreamData } from '@shared/types/local-session-protocol'
import type {
  HostMachineStream,
  HostMachineStreamOptions,
} from '../application/host-machine-connection'
import { createLogger } from '../logger'
import { SerializedLocalSessionFrame } from './local-session-serialized-frame'

const logger = createLogger('session-host/machine-streams')

/**
 * Encoded stream bytes one connection may have queued or written and not yet acknowledged. 256
 * terminals with a 768 KiB frame in flight each would otherwise hold 192 MiB of the Host's 256 MB
 * outbound budget.
 */
export const MACHINE_STREAM_CREDIT_BYTES = 8 * 1024 * 1024
/**
 * Stream frames are written bounded by this, so they skip the large-frame reservation and are
 * written while large answers wait for room. A terminal frame is at most 128 KiB of text, which
 * JSON escaping can grow to 768 KiB.
 */
export const MACHINE_STREAM_FRAME_MAX_BYTES = 1024 * 1024

export type MachineStreamFrameWriter = (
  frame: SerializedLocalSessionFrame,
  options: { readonly maxBytes: number },
) => Promise<void>

interface StreamState {
  readonly id: string
  readonly options: HostMachineStreamOptions
  nextSeq: number
  /** Frames granted credit and not yet acknowledged, oldest first. */
  readonly unacknowledged: { readonly seq: number; readonly bytes: number }[]
}

interface WaitingFrame {
  readonly stream: StreamState
  readonly seq: number
  readonly frame: SerializedLocalSessionFrame
  readonly bytes: number
  readonly settle: (queued: boolean) => void
}

/**
 * The machine streams of one connection and their shared credit (revision 34, ADR 0079). A frame
 * waits, in arrival order, until the connection's unacknowledged bytes leave room for it; the
 * client returns credit with a `received` acknowledgement once it has read the frame.
 */
export class LocalSessionMachineStreams {
  private readonly streams = new Map<string, StreamState>()
  private readonly waiting: WaitingFrame[] = []
  private outstanding = 0
  private closed = false

  private readonly write: MachineStreamFrameWriter
  private readonly creditBytes: number

  constructor(write: MachineStreamFrameWriter, creditBytes = MACHINE_STREAM_CREDIT_BYTES) {
    this.write = write
    this.creditBytes = creditBytes
  }

  /** Bytes queued or written to the client and not yet acknowledged. */
  get outstandingBytes() {
    return this.outstanding
  }

  open(options: HostMachineStreamOptions = {}) {
    const state: StreamState = { id: randomUUID(), options, nextSeq: 0, unacknowledged: [] }
    if (this.closed) {
      options.onClose?.()
    } else {
      this.streams.set(state.id, state)
    }
    const stream: HostMachineStream = {
      streamId: state.id,
      send: (data) => this.send(state, data),
      close: () => this.closeStream(state.id),
    }
    return stream
  }

  acknowledge(streamId: string, ack: MachineStreamAck) {
    const state = this.streams.get(streamId)
    // A stream that already closed returned its credit when it closed.
    if (!state) return
    if (ack.kind !== 'received') {
      try {
        state.options.onAcknowledge?.(ack)
      } catch (error) {
        logger.warn('A machine stream acknowledgement failed', { error: String(error) })
      }
      return
    }
    while (state.unacknowledged[0] !== undefined && state.unacknowledged[0].seq <= ack.through) {
      const acknowledged = state.unacknowledged.shift()
      if (acknowledged) this.outstanding -= acknowledged.bytes
    }
    this.grant()
  }

  close() {
    if (this.closed) return
    this.closed = true
    for (const streamId of [...this.streams.keys()]) this.closeStream(streamId)
  }

  private send(state: StreamState, data: MachineStreamData) {
    if (this.closed || !this.streams.has(state.id)) return Promise.resolve(false)
    const seq = state.nextSeq
    state.nextSeq += 1
    const json = JSON.stringify({ kind: 'stream', streamId: state.id, seq, data })
    const frame = new SerializedLocalSessionFrame('stream', json)
    return new Promise<boolean>((settle) => {
      this.waiting.push({ stream: state, seq, frame, bytes: Buffer.byteLength(json), settle })
      this.grant()
    })
  }

  /** Writes waiting frames in order while credit allows; one frame larger than it goes alone. */
  private grant() {
    while (this.waiting[0] !== undefined) {
      const next = this.waiting[0]
      if (this.outstanding > 0 && this.outstanding + next.bytes > this.creditBytes) return
      this.waiting.shift()
      this.outstanding += next.bytes
      next.stream.unacknowledged.push({ seq: next.seq, bytes: next.bytes })
      // A failed write means the connection is closing; its close settles the rest.
      this.write(next.frame, { maxBytes: MACHINE_STREAM_FRAME_MAX_BYTES }).catch(() => undefined)
      next.settle(true)
    }
  }

  private closeStream(streamId: string) {
    const state = this.streams.get(streamId)
    if (!state) return
    this.streams.delete(streamId)
    for (const unacknowledged of state.unacknowledged) this.outstanding -= unacknowledged.bytes
    state.unacknowledged.length = 0
    for (let index = this.waiting.length - 1; index >= 0; index -= 1) {
      const waiting = this.waiting[index]
      if (waiting?.stream !== state) continue
      this.waiting.splice(index, 1)
      waiting.settle(false)
    }
    try {
      state.options.onClose?.()
    } catch (error) {
      logger.warn('A machine stream close hook failed', { error: String(error) })
    }
    this.grant()
  }
}
