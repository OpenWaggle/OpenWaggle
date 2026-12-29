import type { SessionHostEventCursor, SessionHostEventPayload } from './session-host-event'

export interface SessionHostEventEnvelope {
  readonly cursor: SessionHostEventCursor
  readonly timestamp: number
  readonly payload: SessionHostEventPayload
}

export type SessionHostEventResyncReason =
  | 'host-restarted'
  | 'cursor-expired'
  | 'cursor-ahead'
  | 'slow-consumer'

export type SessionHostEventReplayResult =
  | {
      readonly status: 'ready'
      readonly events: readonly SessionHostEventEnvelope[]
      readonly cursor: SessionHostEventCursor
    }
  | {
      readonly status: 'resync-required'
      readonly reason: SessionHostEventResyncReason
      readonly cursor: SessionHostEventCursor
    }

export type SessionHostEventDelivery =
  | { readonly status: 'event'; readonly event: SessionHostEventEnvelope }
  | { readonly status: 'cursor-advanced'; readonly cursor: SessionHostEventCursor }
  | {
      readonly status: 'resync-required'
      readonly reason: SessionHostEventResyncReason
      readonly cursor: SessionHostEventCursor
    }
  | { readonly status: 'closed' }
