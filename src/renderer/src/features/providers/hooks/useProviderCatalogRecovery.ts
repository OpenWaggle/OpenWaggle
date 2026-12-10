import { useEffect } from 'react'
import { retryFailedRead } from '@/queries/failed-read-retry'
import { api } from '@/shared/lib/ipc'
import { useProviderStore } from '../state/provider-store'

function reloadProviderCatalog() {
  void useProviderStore.getState().loadProviderModels(undefined, { keepError: true })
}

/**
 * Reads the provider catalog again once the Session Host can answer, as a failed panel read does:
 * when the Host asks the window to read everything again (it restarted), and after a backoff while
 * the last load failed in a way waiting heals (`retryFailedRead`). Mount once, at the app root.
 */
export function useProviderCatalogRecovery() {
  const failure = useProviderStore((state) => state.catalogLoadFailure)

  useEffect(() => api.onSessionHostResyncRequired(reloadProviderCatalog), [])

  useEffect(() => {
    if (failure === null) return
    const wait = retryFailedRead({
      state: { status: 'error', error: failure.error, errorUpdateCount: failure.failures },
    })
    if (wait === false) return
    const timer = setTimeout(reloadProviderCatalog, wait)
    return () => clearTimeout(timer)
  }, [failure])
}
