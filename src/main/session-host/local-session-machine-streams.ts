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
/** Stream frames one connection may have unacknowledged, so many tiny frames stay bounded too. */
export const MACHINE_STREAM_CREDIT_FRAMES = 1024
/**
 * Frames one stream may have waiting for credit. A producer awaits `send`, so it has one; past
 * this the producer is not waiting and the stream closes instead of growing.
 */
export const MAX_WAITING_FRAMES_PER_STREAM = 64
/**
 * Stream frames are written bounded by this, so they skip the global budget's large-frame
 * reservation. On one connection they still wait behind frames handed to the writer before them.
 * A terminal frame is at most 128 KiB of text, which JSON escaping can grow to 768 KiB.
 */
export const MACHINE_STREAM_FRAME_MAX_BYTES = 1024 * 1024

export type MachineStreamFrameWriter = (
  frame: SerializedLocalSessionFrame,
  options: { readonly maxBytes: number },
) => Promise<void>

/** A frame granted credit; its credit returns once it is acknowledged, or written and orphaned. */
interface CreditedFrame {
  readonly seq: number
  readonly bytes: number
  written: boolean
  /** Its stream closed before it was written; its credit returns when the write ends. */
  orphaned: boolean
  returned: boolean
}

interface StreamState {
  readonly id: string
  readonly options: HostMachineStreamOptions
  nextSeq: number
  waiting: number
  /** Frames granted credit and not yet acknowledged, oldest first. */
  readonly unacknowledged: CreditedFrame[]
}

interface WaitingFrame {
  readonly stream: StreamState
  readonly seq: number
  readonly frame: SerializedLocalSessionFrame
  readonly bytes: number
  readonly settle: (queued: boolean) => void
}

function runHook(label: string, hook: () => void) {
  try {
    hook()
  } catch (error) {
    logger.warn(label, { error: error instanceof Error ? error.message : String(error) })
  }
}

/**
 * The machine streams of one connection and their shared credit (revision 34, ADR 0079). A frame
 * waits, in arrival order, until the connection's unacknowledged bytes and frames leave room for
 * it; the client returns credit with a `received` acknowledgement once it has read the frame.
 */
export class LocalSessionMachineStreams {
  private readonly streams = new Map<string, StreamState>()
  private readonly waiting: WaitingFrame[] = []
  private outstanding = 0
  private outstandingFrames = 0
  private closed = false

  private readonly write: MachineStreamFrameWriter
  private readonly creditBytes: number
  private readonly creditFrames: number

  constructor(
    write: MachineStreamFrameWriter,
    credit: { readonly bytes?: number; readonly frames?: number } = {},
  ) {
    this.write = write
    this.creditBytes = credit.bytes ?? MACHINE_STREAM_CREDIT_BYTES
    this.creditFrames = credit.frames ?? MACHINE_STREAM_CREDIT_FRAMES
  }

  /** Bytes queued or written to the client and not yet acknowledged. */
  get outstandingBytes() {
    return this.outstanding
  }

  open(options: HostMachineStreamOptions = {}) {
    const state: StreamState = {
      id: randomUUID(),
      options,
      nextSeq: 0,
      waiting: 0,
      unacknowledged: [],
    }
    if (this.closed) {
      // The caller holds the stream before it learns that it ended.
      queueMicrotask(() => runHook('A machine stream close hook failed', () => options.onClose?.()))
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
      runHook('A machine stream acknowledgement failed', () => state.options.onAcknowledge?.(ack))
      return
    }
    while (state.unacknowledged[0] !== undefined && state.unacknowledged[0].seq <= ack.through) {
      const acknowledged = state.unacknowledged.shift()
      if (acknowledged) this.returnCredit(acknowledged)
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
    if (state.waiting >= MAX_WAITING_FRAMES_PER_STREAM) {
      logger.warn('Closing a machine stream whose producer does not wait for credit', {
        waitingFrames: state.waiting,
      })
      this.closeStream(state.id)
      return Promise.resolve(false)
    }
    const seq = state.nextSeq
    state.nextSeq += 1
    state.waiting += 1
    const json = JSON.stringify({ kind: 'stream', streamId: state.id, seq, data })
    const frame = new SerializedLocalSessionFrame('stream', json)
    return new Promise<boolean>((settle) => {
      this.waiting.push({ stream: state, seq, frame, bytes: Buffer.byteLength(json), settle })
      this.grant()
    })
  }

  private hasCredit(bytes: number) {
    if (this.outstandingFrames === 0) return true
    return (
      this.outstanding + bytes <= this.creditBytes && this.outstandingFrames < this.creditFrames
    )
  }

  /** Writes waiting frames in order while credit allows; one frame larger than it goes alone. */
  private grant() {
    while (!this.closed && this.waiting[0] !== undefined) {
      const next = this.waiting[0]
      if (!this.hasCredit(next.bytes)) return
      this.waiting.shift()
      next.stream.waiting -= 1
      this.outstanding += next.bytes
      this.outstandingFrames += 1
      const credited: CreditedFrame = {
        seq: next.seq,
        bytes: next.bytes,
        written: false,
        orphaned: false,
        returned: false,
      }
      next.stream.unacknowledged.push(credited)
      // A failed write means the connection is closing; its close settles the rest.
      void this.write(next.frame, { maxBytes: MACHINE_STREAM_FRAME_MAX_BYTES })
        .catch(() => undefined)
        .finally(() => this.written(credited))
      next.settle(true)
    }
  }

  private written(credited: CreditedFrame) {
    credited.written = true
    if (!credited.orphaned) return
    this.returnCredit(credited)
    this.grant()
  }

  private returnCredit(credited: CreditedFrame) {
    if (credited.returned) return
    credited.returned = true
    this.outstanding -= credited.bytes
    this.outstandingFrames -= 1
  }

  private closeStream(streamId: string) {
    const state = this.streams.get(streamId)
    if (!state) return
    this.streams.delete(streamId)
    // A frame still in the outbox holds its credit until it is written.
    for (const credited of state.unacknowledged) {
      if (credited.written) this.returnCredit(credited)
      else credited.orphaned = true
    }
    state.unacknowledged.length = 0
    for (let index = this.waiting.length - 1; index >= 0; index -= 1) {
      const waiting = this.waiting[index]
      if (waiting?.stream !== state) continue
      this.waiting.splice(index, 1)
      waiting.settle(false)
    }
    state.waiting = 0
    runHook('A machine stream close hook failed', () => state.options.onClose?.())
    this.grant()
  }
}
