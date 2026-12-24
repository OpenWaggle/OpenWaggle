import { useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { applyParallelWaggleGroupEvent } from '@/queries/parallel-waggle-groups'
import { queryKeys } from '@/queries/query-keys'
import { api } from '@/shared/lib/ipc'

/**
 * Keeps the cached group list as the Host publishes it. A group spans Sessions, so
 * `parallel-waggle-group-changed` is sessionless: its payload is the whole summary (or the
 * removal), applied as it arrives. A resync means events were missed, so the list is read again.
 * Mount once, in the shell.
 */
export function useParallelWaggleGroupSync() {
  const queryClient = useQueryClient()
  useEffect(() => {
    const unsubscribeEvents = api.onSessionHostEvent((event) => {
      if (event.payload.kind !== 'parallel-waggle-group-changed') return
      applyParallelWaggleGroupEvent(queryClient, event.payload.event)
    })
    const unsubscribeResync = api.onSessionHostResyncRequired(() => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.parallelWaggleGroups })
      void queryClient.invalidateQueries({ queryKey: queryKeys.parallelWaggleHeldSessions })
    })
    return () => {
      unsubscribeEvents()
      unsubscribeResync()
    }
  }, [queryClient])
}
