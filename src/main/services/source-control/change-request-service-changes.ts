import type { SourceControlRepositoryIdentity } from '@shared/types/change-request'
import type { ChangeRequestTarget } from '@shared/types/change-request-driver'

/*
 * "This request changed" notices from the change-request service. A watch or a link follower
 * subscribes to one request, or to all of them, and reads fresh when told. While a request has a
 * subscriber, a driver with live events is listened to for it.
 */

export type ChangeRequestChangeReason =
  /** A write through the service succeeded. */
  | 'write'
  /** A caller dropped the cached state, for example after a write outside the service. */
  | 'invalidated'
  /** The host's live events said the request may have changed. */
  | 'host-event'
  /** A read answered something different from the answer it replaced. */
  | 'read-changed'

export interface ChangeRequestChange {
  readonly repository: SourceControlRepositoryIdentity
  readonly number: number
  readonly reason: ChangeRequestChangeReason
  /** The write answered the request as it left it, and read listeners heard that answer. */
  readonly readReported?: boolean
}

export type ChangeRequestChangeListener = (change: ChangeRequestChange) => void

interface RequestSubscription {
  readonly listeners: Set<ChangeRequestChangeListener>
  stopHostEvents: (() => void) | null
}

export interface ChangeRequestChangeFeedOptions {
  /** The key two targets of the same request share. */
  readonly keyOf: (target: ChangeRequestTarget) => string
  /** Start listening to the host for one request; null when its driver has no live events. */
  readonly startHostEvents: (target: ChangeRequestTarget) => (() => void) | null
}

function deliver(listeners: Iterable<ChangeRequestChangeListener>, change: ChangeRequestChange) {
  for (const listener of [...listeners]) {
    try {
      listener(change)
    } catch {
      // One failing subscriber must not keep the notice from the others.
    }
  }
}

export function createChangeRequestChangeFeed(options: ChangeRequestChangeFeedOptions) {
  const byRequest = new Map<string, RequestSubscription>()
  const everyRequest = new Set<ChangeRequestChangeListener>()

  function subscribe(target: ChangeRequestTarget, listener: ChangeRequestChangeListener) {
    const key = options.keyOf(target)
    let subscription = byRequest.get(key)
    if (!subscription) {
      const created: RequestSubscription = { listeners: new Set(), stopHostEvents: null }
      byRequest.set(key, created)
      created.stopHostEvents = options.startHostEvents(target)
      subscription = created
    }
    subscription.listeners.add(listener)
    const owned = subscription
    return () => {
      owned.listeners.delete(listener)
      if (owned.listeners.size > 0 || byRequest.get(key) !== owned) return
      byRequest.delete(key)
      owned.stopHostEvents?.()
    }
  }

  function subscribeAll(listener: ChangeRequestChangeListener) {
    everyRequest.add(listener)
    return () => {
      everyRequest.delete(listener)
    }
  }

  function emit(change: ChangeRequestChange) {
    const subscription = byRequest.get(options.keyOf(change))
    if (subscription) deliver(subscription.listeners, change)
    deliver(everyRequest, change)
  }

  return { subscribe, subscribeAll, emit }
}
