import { type QueryClient, useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'

/*
 * One subscription per query client, shared by every mounted reader: the first reader starts it,
 * the last one to unmount stops it.
 */

interface Subscription {
  consumers: number
  readonly stop: () => void
}

/** A subscription that `start` opens for one query client; it answers how to stop it. */
interface SharedQuerySubscription {
  readonly start: (queryClient: QueryClient) => () => void
  readonly held: WeakMap<QueryClient, Subscription>
}

export function sharedQuerySubscription(start: (queryClient: QueryClient) => () => void) {
  const subscription: SharedQuerySubscription = { start, held: new WeakMap() }
  return subscription
}

/** Holds `subscription` while the calling component is mounted. */
export function useSharedQuerySubscription(subscription: SharedQuerySubscription) {
  const queryClient = useQueryClient()
  useEffect(() => {
    const { held, start } = subscription
    const existing = held.get(queryClient)
    if (existing) existing.consumers += 1
    else held.set(queryClient, { consumers: 1, stop: start(queryClient) })
    return () => {
      const current = held.get(queryClient)
      if (!current) return
      current.consumers -= 1
      if (current.consumers > 0) return
      current.stop()
      held.delete(queryClient)
    }
  }, [queryClient, subscription])
}
