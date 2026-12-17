import type { OllamaConnectOutcome } from '@shared/types/first-run'
import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useProviderCatalogRetry } from '@/features/settings/hooks'
import { api } from '@/shared/lib/ipc'
import { ipcFailureMessage } from '@/shared/lib/ipc-error-message'

/** Ollama may be started while the dialog shows; it is probed again on focus after this. */
const OLLAMA_PROBE_STALE_MS = 30_000

const ALREADY_CONFIGURED_MESSAGE =
  'Your models.json already has an Ollama entry that cannot be used yet. Check that entry, or Settings › Connections.'

/** Kept out of `queryKeys`, which the first load holds: only the dialog reads it. */
const OLLAMA_QUERY_KEY = ['firstRunOllama'] as const

const ollamaDetectionQuery = queryOptions({
  queryKey: OLLAMA_QUERY_KEY,
  queryFn: () => api.detectOllama(),
  staleTime: OLLAMA_PROBE_STALE_MS,
  refetchOnWindowFocus: true,
})

/**
 * A local Ollama server for the first-run dialog, probed while its provider page shows and Pi lists
 * no Ollama, and connected by adding its models to Pi's `models.json`, after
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
    onSettled: () => queryClient.invalidateQueries({ queryKey: OLLAMA_QUERY_KEY }),
  })
  const failure =
    connect.data?.outcome === 'failed'
      ? connect.data.message
      : // The offer shows only while Pi lists no Ollama, so this is an entry Pi cannot use.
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
