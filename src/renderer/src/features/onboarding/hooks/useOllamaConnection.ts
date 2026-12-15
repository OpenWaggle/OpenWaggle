import type { OllamaConnectOutcome } from '@shared/types/first-run'
import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useProviderCatalogRetry } from '@/features/settings/hooks'
import { queryKeys } from '@/queries/query-keys'
import { api } from '@/shared/lib/ipc'
import { ipcFailureMessage } from '@/shared/lib/ipc-error-message'

/** Ollama may be started while the checklist shows; it is probed again on focus after this. */
const OLLAMA_PROBE_STALE_MS = 30_000

const ALREADY_CONFIGURED_MESSAGE =
  "Pi's models.json already has an Ollama entry, but Pi cannot use it yet. Check that entry, or Settings › Connections."

const ollamaDetectionQuery = queryOptions({
  queryKey: queryKeys.firstRunOllama,
  queryFn: () => api.detectOllama(),
  staleTime: OLLAMA_PROBE_STALE_MS,
  refetchOnWindowFocus: true,
})

/**
 * A local Ollama server for the first-run checklist, probed while the provider step shows (no
 * provider is connected yet), and connected by adding its models to Pi's `models.json`, after
 * which the provider catalog is read again so its models count as connected.
 */
export function useOllamaConnection() {
  const reloadProviderCatalog = useProviderCatalogRetry()
  const queryClient = useQueryClient()
  const { data: detection } = useQuery(ollamaDetectionQuery)
  const connect = useMutation({
    mutationFn: async () => {
      const outcome: OllamaConnectOutcome = await api.connectOllama()
      // Only a new entry changes the catalog; an existing one is reported as it is.
      if (outcome.outcome !== 'connected' || (await reloadProviderCatalog())) return outcome
      return {
        outcome: 'failed',
        message: 'Ollama was added, but the model list could not be read. Restart OpenWaggle.',
      } satisfies OllamaConnectOutcome
    },
    // Ollama's models may have changed while it was connected; the next probe reads them again.
    onSettled: () => queryClient.invalidateQueries({ queryKey: queryKeys.firstRunOllama }),
  })
  const failure =
    connect.data?.outcome === 'failed'
      ? connect.data.message
      : // The offer shows only while no provider is connected, so an entry Pi cannot use.
        connect.data?.outcome === 'already-configured'
        ? ALREADY_CONFIGURED_MESSAGE
        : connect.error
          ? ipcFailureMessage(connect.error, 'Could not connect Ollama.')
          : null

  return {
    running: detection?.running === true,
    models: detection?.models ?? [],
    connecting: connect.isPending,
    failure,
    connect: () => connect.mutate(),
  }
}
