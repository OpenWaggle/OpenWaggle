import type { SchemaType } from '@shared/schema'
import type { localSessionCommandResultSchema } from '@shared/schemas/local-session-command-response'
import type {
  MACHINE_STREAM_KINDS,
  machineStreamAckSchema,
} from '@shared/schemas/local-session-machine'
import type { localSessionNegotiationResultSchema } from '@shared/schemas/local-session-negotiation'
import type {
  localSessionClientHelloSchema,
  localSessionCommandPayloadSchema,
} from '@shared/schemas/local-session-protocol'
import type { SessionHostErrorKind } from '../domain/session-host-refusals'
import type { BackgroundRunSnapshot } from './background-run'
import type { SessionHostEventCursor, SessionHostEventEnvelope } from './session-host-event'
import type { TerminalEventPayload } from './terminal'
import type { WorkspaceFilesChangedEvent } from './workspace-files'
export const LOCAL_SESSION_PROTOCOL_NAME = 'openwaggle-local-session' as const
export const LOCAL_SESSION_MAX_CLIENT_VERSION_LENGTH = 128
export const LOCAL_SESSION_MAX_SUPPORTED_REVISIONS = 16
export const LOCAL_SESSION_SUBSCRIPTION_SESSION_LIMIT = 128
export * from './local-session-protocol-revisions'
export { SESSION_WAGGLE_CONTRACT_VERSION } from './local-session-waggle'

export type LocalSessionClientHello = SchemaType<typeof localSessionClientHelloSchema>
export type LocalSessionCommandPayload = SchemaType<typeof localSessionCommandPayloadSchema>
export type LocalSessionCommandResult = SchemaType<typeof localSessionCommandResultSchema>
export type LocalSessionNegotiationResult = SchemaType<typeof localSessionNegotiationResultSchema>

/** The kinds of machine stream, from the one list the wire schema reads too. */
export type MachineStreamKind = (typeof MACHINE_STREAM_KINDS)[number]

/** What each kind of machine stream carries; a kind added to the list must be added here. */
interface MachineStreamEvents extends Record<MachineStreamKind, unknown> {
  readonly 'terminal-event': TerminalEventPayload
  readonly 'workspace-files-changed': WorkspaceFilesChangedEvent
}

/**
 * What a machine stream carries (revision 34, ADR 0079): terminal output and runtime events, and
 * changes under a watched Working path. The stream's identity says where it goes.
 */
export type MachineStreamData = {
  readonly [Kind in MachineStreamKind]: {
    readonly kind: Kind
    readonly event: MachineStreamEvents[Kind]
  }
}[MachineStreamKind]

/** What a `stream-ack` frame acknowledges; see `machineStreamAckSchema`. */
export type MachineStreamAck = SchemaType<typeof machineStreamAckSchema>

export type LocalSessionServerFrame =
  | {
      readonly kind: 'response'
      readonly requestId: string
      readonly payload: unknown
    }
  | {
      readonly kind: 'error'
      readonly requestId?: string
      readonly code: string
      /** What kind of failure it is, which the CLI exits with (ADR 0063). */
      readonly errorKind: SessionHostErrorKind
      readonly message: string
      readonly retryable: boolean
    }
  | {
      readonly kind: 'subscribed'
      readonly requestId: string
      readonly subscriptionId: string
      readonly cursor: SessionHostEventCursor
      readonly activeRuns?: readonly BackgroundRunSnapshot[]
    }
  | {
      readonly kind: 'unsubscribed'
      readonly requestId: string
      readonly subscriptionId: string
    }
  | {
      readonly kind: 'event'
      readonly subscriptionId: string
      readonly event: SessionHostEventEnvelope
    }
  | {
      readonly kind: 'cursor-advanced'
      readonly subscriptionId: string
      readonly cursor: SessionHostEventCursor
    }
  | {
      readonly kind: 'resync-required'
      readonly requestId?: string
      readonly subscriptionId?: string
      readonly reason: 'host-restarted' | 'cursor-expired' | 'cursor-ahead' | 'slow-consumer'
      readonly cursor: SessionHostEventCursor
    }
  | {
      readonly kind: 'subscription-closed'
      readonly subscriptionId: string
    }
  | {
      /** A machine stream frame; the client acknowledges `seq` to return its credit. */
      readonly kind: 'stream'
      readonly streamId: string
      readonly seq: number
      readonly data: MachineStreamData
    }
