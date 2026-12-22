import type { SessionHostErrorKind } from '@shared/domain/session-host-refusals'
import {
  isInteractiveMachineChannel,
  isMachineChannelAdmittedWhileDraining,
} from '@shared/types/host-ui-machine-channels/revision-35'
import type { LocalSessionClientFrame } from '@shared/types/local-session-client-frame'
import type { HostMachineConnection } from '../application/host-machine-connection'
import { createLogger } from '../logger'
import { commandFailure } from './local-session-command-frame'
import { localSessionErrorFrameCode } from './local-session-error-frame'
import {
  LocalSessionMachineLanes,
  MAX_MACHINE_FRAMES_PER_CONNECTION,
} from './local-session-machine-lanes'
import {
  LocalSessionMachineOutbox,
  LocalSessionMachineOutboxOverflowError,
} from './local-session-machine-outbox'
import {
  LocalSessionMachineStreams,
  MACHINE_STREAM_CREDIT_FRAMES,
} from './local-session-machine-streams'
import type { LocalSessionOutboundSendOptions } from './local-session-outbound-writer'
import { SerializedLocalSessionFrame } from './local-session-serialized-frame'
import type {
  AuthenticatedLocalSessionCaller,
  LocalSessionServerDependencies,
} from './local-session-server'
import { describeLocalSessionServerError } from './local-session-server-frame'
import { sessionCommandFailureMessage } from './session-command-failure-message'

const logger = createLogger('session-host/machine-connection')

type MachineFrame = Extract<LocalSessionClientFrame, { kind: 'machine' }>
type StreamAckFrame = Extract<LocalSessionClientFrame, { kind: 'stream-ack' }>

/** An error frame is small; bounded, it is written while large answers wait for room. */
const ERROR_FRAME_MAX_BYTES = 64 * 1024
/**
 * Answers are written bounded by this, so they skip the global budget's large-frame reservation.
 * A larger answer falls back to the reserved path, encoded once, and holds the connection's later
 * frames.
 */
const MACHINE_ANSWER_MAX_BYTES = 1024 * 1024
/** Every frame that can wait in the outbox: answers, stream frames and one refusal. */
const MAX_OUTBOX_WAITING = MAX_MACHINE_FRAMES_PER_CONNECTION + MACHINE_STREAM_CREDIT_FRAMES + 8

/** The caller machine frames are for: the desktop app, with no profile authority. */
export function isDesktopMachineCaller(caller: AuthenticatedLocalSessionCaller | null) {
  return caller?.callerId === 'gui:local-user' && caller.profileAuthority === undefined
}

/** A machine frame's decoded size, which counts against its connection's bound. */
function machineFrameBytes(frame: MachineFrame) {
  return (
    frame.requestId.length +
    frame.channel.length +
    frame.laneKey.length +
    JSON.stringify(frame.args).length
  )
}

export interface LocalSessionConnectionMachineInput {
  readonly dependencies: LocalSessionServerDependencies
  readonly caller: () => AuthenticatedLocalSessionCaller | null
  readonly negotiatedRevision: () => number | null
  readonly send: (value: unknown, options?: LocalSessionOutboundSendOptions) => Promise<void>
  /** Closes the connection of a client that stopped reading. */
  readonly destroy: () => void
  /** Overrides the channel sets of `revision-35.ts`, for tests while those lists are empty. */
  readonly channels?: {
    readonly isInteractive: (channel: string) => boolean
    readonly admittedWhileDraining: (channel: string) => boolean
  }
}

/**
 * The machine side of one Local Session connection (revision 35, ADR 0079): `machine` frames run
 * in lanes, and the Host's machine streams to this client share its credit. The connection hands
 * it frames of the desktop caller only (`isDesktopMachineCaller`).
 */
export class LocalSessionConnectionMachine {
  private readonly outbox: LocalSessionMachineOutbox
  private readonly streams: LocalSessionMachineStreams
  private readonly lanes: LocalSessionMachineLanes<MachineFrame>
  private readonly aborted = new AbortController()
  private readonly closeListeners = new Set<() => void>()
  private readonly connection: HostMachineConnection
  private readonly isInteractive: (channel: string) => boolean
  private readonly admittedWhileDraining: (channel: string) => boolean

  private readonly input: LocalSessionConnectionMachineInput

  constructor(input: LocalSessionConnectionMachineInput) {
    this.input = input
    this.isInteractive = input.channels?.isInteractive ?? isInteractiveMachineChannel
    this.admittedWhileDraining =
      input.channels?.admittedWhileDraining ?? isMachineChannelAdmittedWhileDraining
    this.outbox = new LocalSessionMachineOutbox({
      send: input.send,
      maxWaiting: MAX_OUTBOX_WAITING,
      overflow: () => {
        logger.warn('Closing a Local Session connection that does not read its machine frames.')
        input.destroy()
      },
    })
    this.streams = new LocalSessionMachineStreams((frame, options) =>
      this.outbox.write(frame, options),
    )
    this.lanes = new LocalSessionMachineLanes<MachineFrame>({ run: (frame) => this.run(frame) })
    this.connection = {
      connectionId: globalThis.crypto.randomUUID(),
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

  /**
   * Queues `frame` on its lane. A frame over a bound is answered here, and the read loop awaits
   * that answer, so a client that floods and does not read stops being read.
   */
  async admit(frame: MachineFrame) {
    const admission = this.lanes.admit(frame, machineFrameBytes(frame))
    if (admission === 'admitted') return
    await this.writeError(frame.requestId, {
      ...localSessionErrorFrameCode('machine_lane_backpressure'),
      message: 'Too many machine requests are waiting; try again shortly.',
      retryable: true,
    }).catch(() => undefined)
  }

  acknowledge(frame: StreamAckFrame) {
    this.streams.acknowledge(frame.streamId, frame.ack)
  }

  close() {
    if (this.aborted.signal.aborted) return
    this.aborted.abort(new Error('Local Session client disconnected.'))
    this.lanes.close()
    this.streams.close()
    this.outbox.close()
    for (const listener of [...this.closeListeners]) {
      try {
        listener()
      } catch (error) {
        logger.warn('A machine connection close listener failed', {
          error: error instanceof Error ? error.message : String(error),
        })
      }
    }
    this.closeListeners.clear()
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
    const json = JSON.stringify({ kind: 'error', requestId, code, errorKind, message, retryable })
    return this.outbox
      .write(new SerializedLocalSessionFrame('error', json), {
        maxBytes: ERROR_FRAME_MAX_BYTES,
        label: 'machine:error',
      })
      .catch((error: unknown) => {
        // An overflow closes the connection, which is the answer then.
        if (!(error instanceof LocalSessionMachineOutboxOverflowError)) throw error
      })
  }

  private acquireOperation(channel: string) {
    try {
      const release = this.input.dependencies.liveness.acquire('operation', {
        whileDraining: this.admittedWhileDraining(channel),
      })
      return { release }
    } catch (error) {
      return { error }
    }
  }

  private async run(frame: MachineFrame) {
    const caller = this.input.caller()
    const negotiatedRevision = this.input.negotiatedRevision()
    if (!caller || negotiatedRevision === null || this.aborted.signal.aborted) return
    const { dependencies } = this.input
    const operation = this.acquireOperation(frame.channel)
    if (!operation.release) {
      await this.writeError(frame.requestId, {
        ...localSessionErrorFrameCode('host_draining'),
        message: describeLocalSessionServerError(operation.error),
        retryable: true,
      })
      return
    }
    // A keystroke or an acknowledgement is not work that background indexing should wait for.
    const untrack = this.isInteractive(frame.channel)
      ? undefined
      : dependencies.inflightCommands?.track({
          contract: 'machine-v1',
          request: { channel: frame.channel },
        })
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
      // Serialized once: its size counts against the outbox, and the writer encodes it as is.
      const json = JSON.stringify({ kind: 'response', requestId: frame.requestId, payload })
      await this.outbox.write(new SerializedLocalSessionFrame('response', json), {
        maxBytes: MACHINE_ANSWER_MAX_BYTES,
        label: `machine:${frame.channel}`,
      })
    } catch (error) {
      if (this.aborted.signal.aborted || error instanceof LocalSessionMachineOutboxOverflowError) {
        return
      }
      await this.writeError(frame.requestId, {
        ...commandFailure(error),
        message: sessionCommandFailureMessage(error),
      })
    } finally {
      operation.release()
      untrack?.()
    }
  }
}
