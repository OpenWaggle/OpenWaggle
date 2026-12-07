import { randomUUID } from 'node:crypto'
import type { SessionHostErrorKind } from '@shared/domain/session-host-refusals'
import { isInteractiveMachineChannel } from '@shared/types/host-ui-machine-channels/revision-34'
import type { LocalSessionClientFrame } from '@shared/types/local-session-client-frame'
import type { HostMachineConnection } from '../application/host-machine-connection'
import { commandFailure } from './local-session-command-frame'
import { localSessionErrorFrameCode } from './local-session-error-frame'
import { LocalSessionMachineLanes } from './local-session-machine-lanes'
import { LocalSessionMachineStreams } from './local-session-machine-streams'
import type { LocalSessionOutboundSendOptions } from './local-session-outbound-writer'
import type {
  AuthenticatedLocalSessionCaller,
  LocalSessionServerDependencies,
} from './local-session-server'
import { describeLocalSessionServerError } from './local-session-server-frame'
import { sessionCommandFailureMessage } from './session-command-failure-message'

type MachineFrame = Extract<LocalSessionClientFrame, { kind: 'machine' }>
type StreamAckFrame = Extract<LocalSessionClientFrame, { kind: 'stream-ack' }>

/**
 * Machine answers and stream frames one connection hands its writer at once. The writer closes a
 * connection with too many frames waiting (16 by default), and many lanes can finish together.
 */
const MAX_MACHINE_FRAMES_IN_WRITER = 8
/** An error frame is small; bounded, it is written while large answers wait for room. */
const ERROR_FRAME_MAX_BYTES = 64 * 1024

/** Hands frames to the connection's writer, at most a few at a time, in order. */
class MachineOutbox {
  private inWriter = 0
  private readonly waiting: (() => void)[] = []

  private readonly send: (
    value: unknown,
    options?: LocalSessionOutboundSendOptions,
  ) => Promise<void>

  constructor(send: (value: unknown, options?: LocalSessionOutboundSendOptions) => Promise<void>) {
    this.send = send
  }

  async write(value: unknown, options?: LocalSessionOutboundSendOptions) {
    if (this.inWriter >= MAX_MACHINE_FRAMES_IN_WRITER) {
      await new Promise<void>((resolve) => this.waiting.push(resolve))
    }
    this.inWriter += 1
    try {
      await this.send(value, options)
    } finally {
      this.inWriter -= 1
      this.waiting.shift()?.()
    }
  }
}

export interface LocalSessionConnectionMachineInput {
  readonly dependencies: LocalSessionServerDependencies
  readonly caller: () => AuthenticatedLocalSessionCaller | null
  readonly negotiatedRevision: () => number | null
  readonly send: (value: unknown, options?: LocalSessionOutboundSendOptions) => Promise<void>
}

/**
 * The machine side of one Local Session connection (revision 34, ADR 0079): `machine` frames run
 * in lanes, and the Host's machine streams to this client share its credit.
 */
export class LocalSessionConnectionMachine {
  private readonly outbox: MachineOutbox
  private readonly streams: LocalSessionMachineStreams
  private readonly lanes: LocalSessionMachineLanes<MachineFrame>
  private readonly aborted = new AbortController()
  private readonly closeListeners = new Set<() => void>()
  private readonly connection: HostMachineConnection

  private readonly input: LocalSessionConnectionMachineInput

  constructor(input: LocalSessionConnectionMachineInput) {
    this.input = input
    this.outbox = new MachineOutbox(input.send)
    this.streams = new LocalSessionMachineStreams((frame, options) =>
      this.outbox.write(frame, options),
    )
    this.lanes = new LocalSessionMachineLanes<MachineFrame>({
      run: (frame) => this.run(frame),
      refuse: (frame) => {
        void this.refuseBusyLane(frame)
      },
    })
    this.connection = {
      connectionId: randomUUID(),
      openStream: (options) => this.streams.open(options),
      onClose: (listener) => {
        if (this.aborted.signal.aborted) {
          listener()
          return () => undefined
        }
        this.closeListeners.add(listener)
        return () => this.closeListeners.delete(listener)
      },
    }
  }

  admit(frame: MachineFrame) {
    this.lanes.admit(frame)
  }

  acknowledge(frame: StreamAckFrame) {
    this.streams.acknowledge(frame.streamId, frame.ack)
  }

  close() {
    if (this.aborted.signal.aborted) return
    this.aborted.abort(new Error('Local Session client disconnected.'))
    this.lanes.close()
    this.streams.close()
    for (const listener of [...this.closeListeners]) listener()
    this.closeListeners.clear()
  }

  private async refuseBusyLane(frame: MachineFrame) {
    await this.writeError(frame.requestId, {
      ...localSessionErrorFrameCode('machine_lane_backpressure'),
      message: 'Too many machine requests are waiting; try again shortly.',
      retryable: true,
    }).catch(() => undefined)
  }

  private writeError(
    requestId: string,
    failure: {
      readonly code: string
      readonly errorKind: SessionHostErrorKind
      readonly message: string
      readonly retryable: boolean
    },
  ) {
    const { code, errorKind, message, retryable } = failure
    return this.outbox.write(
      { kind: 'error', requestId, code, errorKind, message, retryable },
      { maxBytes: ERROR_FRAME_MAX_BYTES },
    )
  }

  private async run(frame: MachineFrame) {
    const caller = this.input.caller()
    const negotiatedRevision = this.input.negotiatedRevision()
    if (!caller || negotiatedRevision === null || this.aborted.signal.aborted) return
    const { dependencies } = this.input
    // A keystroke or an acknowledgement is not work that background indexing should wait for.
    const untrack = isInteractiveMachineChannel(frame.channel)
      ? undefined
      : dependencies.inflightCommands?.track({
          contract: 'machine-v1',
          request: { channel: frame.channel },
        })
    let releaseOperation: () => void
    try {
      releaseOperation = dependencies.liveness.acquire('operation')
    } catch (error) {
      untrack?.()
      await this.writeError(frame.requestId, {
        ...localSessionErrorFrameCode('host_draining'),
        message: describeLocalSessionServerError(error),
        retryable: true,
      })
      return
    }
    try {
      if (!dependencies.dispatchMachine) {
        throw new Error('This Session Host does not answer machine requests.')
      }
      const payload = await dependencies.dispatchMachine({
        caller,
        negotiatedRevision,
        channel: frame.channel,
        args: frame.args,
        connection: this.connection,
        signal: this.aborted.signal,
      })
      await this.outbox.write({ kind: 'response', requestId: frame.requestId, payload })
    } catch (error) {
      if (this.aborted.signal.aborted) return
      await this.writeError(frame.requestId, {
        ...commandFailure(error),
        message: sessionCommandFailureMessage(error),
      })
    } finally {
      releaseOperation()
      untrack?.()
    }
  }
}
