import { queryOptions } from '@tanstack/react-query'
import { api } from '@/shared/lib/ipc'

/** Settings > Web search: which services have a saved key. A key itself never comes back. */
export const webSearchQueryKeys = {
  keys: ['webSearchKeys'] as const,
}

export function webSearchKeysQueryOptions() {
  return queryOptions({
    queryKey: webSearchQueryKeys.keys,
    queryFn: () => api.listWebSearchKeys(),
  })
}

/**
 * The web search keys and MCP secrets an older version saved that the keychain would not open
 * when they moved to the Session Host (ADR 0084): Settings asks for each again.
 */
export function unopenedSecretsQueryOptions() {
  return queryOptions({
    queryKey: ['unopenedSecrets'] as const,
    queryFn: () => api.listUnopenedSecrets(),
  })
}

/** What Settings shows beside a key or secret the move could not open. */
export const UNOPENED_SECRET_SENTENCE = 'Saved by an older version of OpenWaggle; enter it again.'
