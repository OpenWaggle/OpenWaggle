import type { MachineStreamAck, MachineStreamData } from '@shared/types/local-session-protocol'

/** An acknowledgement the stream's owner handles, such as the renderer writing terminal output. */
export type MachineStreamOwnerAck = Exclude<MachineStreamAck, { readonly kind: 'received' }>

/**
 * One machine stream to one desktop connection (revision 34, ADR 0079). Frames keep their order
 * and wait for the connection's stream credit, so a client that reads slowly holds back the
 * producer instead of the Host's memory.
 */
export interface HostMachineStream {
  readonly streamId: string
  /**
   * Queues `data` once the connection has credit for it. True when the frame was queued for the
   * client; false when the stream or its connection closed first. A producer awaits each send
   * before the next: a stream with 64 frames waiting for credit closes, and its sends return false.
   */
  readonly send: (data: MachineStreamData) => Promise<boolean>
  /** Ends the stream; frames still waiting for credit are not sent. */
  readonly close: () => void
}

export interface HostMachineStreamOptions {
  /** The client acknowledged something the stream's owner handles. */
  readonly onAcknowledge?: (ack: MachineStreamOwnerAck) => void
  /**
   * Runs once when the stream ends, including when its connection closes. On a connection that
   * already closed it runs after `openStream` returns.
   */
  readonly onClose?: () => void
}

/** The persistent desktop connection a `machine` frame arrived on. */
export interface HostMachineConnection {
  readonly connectionId: string
  readonly openStream: (options?: HostMachineStreamOptions) => HostMachineStream
  /** Runs `listener` once when the connection closes; returns a function that removes it. */
  readonly onClose: (listener: () => void) => () => void
}

/** What an area's machine operation knows about its caller. */
export interface HostMachineDispatchContext {
  readonly connection: HostMachineConnection
  readonly negotiatedRevision: number
  readonly signal?: AbortSignal
}

/** What an area's Host UI operation knows about its caller. */
export interface HostUiDispatchContext {
  /** Undefined for a call made inside the Host. */
  readonly negotiatedRevision: number | undefined
}
