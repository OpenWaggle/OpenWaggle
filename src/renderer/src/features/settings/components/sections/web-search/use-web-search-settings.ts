import { webSearchServiceUsable } from '@shared/types/web-search'
import { AUTOMATIC_WEB_SEARCH, type WebSearchSettings } from '@shared/types/web-search-settings'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { usePreferencesStore } from '@/features/settings/state/preferences-store'
import { ipcErrorMessage } from '@/shared/lib/ipc-error-message'
import { api } from '@/shared/lib/ipc'
import { createRendererLogger } from '@/shared/lib/logger'
import {
  unopenedSecretsQueryOptions,
  webSearchKeysQueryOptions,
  webSearchQueryKeys,
} from '@/queries/web-search'

const logger = createRendererLogger('settings/web-search')

const NO_KEYS: ReadonlySet<string> = new Set()

/**
 * Where a key's Remove was pressed: a service's row in Search with, or the PDFs row. Gemini is
 * both, so a failed removal says why in that place only.
 */
export type KeyPlace = 'service' | 'pdf'

/**
 * Settings > Web search: the setting, saved whole, and the services with a saved key. A save
 * applies to the next message; a key goes to the encrypted store and is never read back.
 */
export function useWebSearchSettings() {
  const settings = usePreferencesStore((state) => state.settings.webSearch)
  const save = usePreferencesStore((state) => state.setWebSearch)
  const queryClient = useQueryClient()
  const keysQuery = useQuery(webSearchKeysQueryOptions())
  const keys = keysQuery.data ? new Set(keysQuery.data) : NO_KEYS
  // An older version's key the keychain would not open, until a key is saved for it again.
  const unopenedQuery = useQuery(unopenedSecretsQueryOptions())
  const unopened = unopenedQuery.data ? new Set(unopenedQuery.data.webSearchKeys) : NO_KEYS
  const [error, setError] = useState<string | null>(null)

  function update(next: WebSearchSettings) {
    setError(null)
    void save(next).catch((cause: unknown) => {
      logger.warn('Could not save the web search settings', { error: ipcErrorMessage(cause) })
      setError(`Could not save: ${ipcErrorMessage(cause)}`)
    })
  }

  function storeKeys(services: readonly string[]) {
    queryClient.setQueryData(webSearchQueryKeys.keys, services)
  }

  const saveKey = useMutation({
    mutationFn: (input: { readonly service: string; readonly key: string }) =>
      api.saveWebSearchKey({ service: input.service, key: input.key.trim() }),
    onSuccess: storeKeys,
  })

  const removeKey = useMutation({
    mutationFn: (input: { readonly service: string; readonly place: KeyPlace }) =>
      api.removeWebSearchKey(input.service),
    onSuccess: (services, { service }) => {
      storeKeys(services)
      // A chosen service that cannot search any more hands every search back to Automatic.
      const left = new Set(services)
      if (settings.service === service && !webSearchServiceUsable(service, left, settings)) {
        update({ ...settings, service: AUTOMATIC_WEB_SEARCH })
      }
    },
  })

  return { settings, keys, unopened, update, error, saveKey, removeKey }
}

export type WebSearchSettingsModel = ReturnType<typeof useWebSearchSettings>
