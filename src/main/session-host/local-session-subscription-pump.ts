import type {
  SessionHostEventEnvelope,
  SessionHostEventResyncReason,
} from '@shared/types/session-host-event'
import type { SessionHostEventSubscription } from '../application/session-host-event-hub'
import {
  appendJsonProperty,
  sessionHostEventJson,
} from '../application/session-host-event-serialization'
import { SerializedLocalSessionFrame } from './local-session-serialized-frame'
import type {
  AuthenticatedLocalSessionCaller,
  LocalSessionServerDependencies,
} from './local-session-server'

export interface ActiveLocalSessionSubscription {
  readonly subscription: SessionHostEventSubscription
  readonly releaseLiveness: () => void
  readonly releaseBudget: () => void
}

export type LocalSessionSubscriptionPumpFrame =
  | { readonly kind: 'event'; readonly event: SessionHostEventEnvelope }
  | { readonly kind: 'cursor-advanced'; readonly cursor: SessionHostEventEnvelope['cursor'] }
  | {
      readonly kind: 'resync-required'
      readonly reason: SessionHostEventResyncReason
      readonly cursor: SessionHostEventEnvelope['cursor']
    }
  | { readonly kind: 'subscription-closed' }

/** Wraps a pre-serialized event envelope in a subscription event frame without re-stringifying it (D8). */
export function serializedSubscriptionEventFrame(
  subscriptionId: string,
  event: SessionHostEventEnvelope,
) {
  return new SerializedLocalSessionFrame(
    'event',
    appendJsonProperty(
      JSON.stringify({ kind: 'event', subscriptionId }),
      'event',
      sessionHostEventJson(event),
    ),
  )
}

export async function localSessionEventIsDenied(
  caller: AuthenticatedLocalSessionCaller | null,
  authorizeEvent: LocalSessionServerDependencies['authorizeEvent'],
  event: SessionHostEventEnvelope,
) {
  if (!caller) return true
  return Boolean(authorizeEvent && !(await authorizeEvent(caller, event)))
}

export async function pumpLocalSessionSubscription(input: {
  readonly subscription: SessionHostEventSubscription
  readonly active: () => boolean
  readonly closed: () => boolean
  readonly eventIsDenied: (event: SessionHostEventEnvelope) => Promise<boolean>
  readonly send: (frame: LocalSessionSubscriptionPumpFrame) => Promise<void>
}) {
  while (!input.closed() && input.active()) {
    const delivery = await input.subscription.next()
    if (delivery.status === 'cursor-advanced') {
      await input.send({ kind: 'cursor-advanced', cursor: delivery.cursor })
      continue
    }
    if (delivery.status === 'event') {
      if (await input.eventIsDenied(delivery.event)) continue
      await input.send({ kind: 'event', event: delivery.event })
      continue
    }
    if (delivery.status === 'resync-required') {
      await input.send({
        kind: 'resync-required',
        reason: delivery.reason,
        cursor: delivery.cursor,
      })
      return
    }
    if (!input.closed()) await input.send({ kind: 'subscription-closed' })
    return
  }
}
