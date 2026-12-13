import type { ProviderCatalogScope, ProviderInfo } from '@shared/types/llm'
import type { Settings } from '@shared/types/settings'
import { catalogLoadsStartedCount, holdsCatalog } from './provider-catalog-loads'
import { normalizeProviderGroups, useProviderStore } from './provider-store'
import { api } from '@/shared/lib/ipc'
import { createRendererLogger } from '@/shared/lib/logger'

const logger = createRendererLogger('provider-catalog-reread')

/** The re-read in flight, so repeated triggers share it. */
let rereading: Promise<void> | null = null

/** Catalogs from the Host are plain JSON built in one order, so equal ones serialize alike. */
function sameCatalog(left: readonly ProviderInfo[], right: readonly ProviderInfo[]) {
  return JSON.stringify(left) === JSON.stringify(right)
}

async function readAgain(settings: Settings, scope: ProviderCatalogScope) {
  const loadsBefore = catalogLoadsStartedCount()
  const projectPath = settings.projectPath
  try {
    const read = normalizeProviderGroups(await api.getProviderModels(projectPath, scope))
    // A load started meanwhile owns the store.
    if (catalogLoadsStartedCount() !== loadsBefore) return
    const held = useProviderStore.getState()
    const holdsRead =
      held.loadError === null &&
      held.catalogLoadFailure === null &&
      holdsCatalog(held.loadedCatalog, scope, projectPath) &&
      sameCatalog(read, held.baseProviderModels)
    if (holdsRead) return
    useProviderStore.setState({
      baseProviderModels: read,
      providerModels: read,
      loadError: null,
      catalogLoadFailure: null,
      loadedCatalog: { scope, projectPath },
    })
  } catch (error) {
    logger.warn('Could not read the provider catalog again', {
      message: error instanceof Error ? error.message : String(error),
    })
  }
}

/**
 * Reads the catalog again in the background. The store changes only when the read differs from
 * what it holds or replaces a failed load; a read that fails keeps what the store holds. Skipped
 * before the first load settles and while a load runs.
 */
export function rereadProviderCatalog(settings: Settings) {
  const state = useProviderStore.getState()
  if (!state.catalogHydrated || state.isLoading) return Promise.resolve()
  rereading ??= readAgain(settings, state.catalogScope).finally(() => {
    rereading = null
  })
  return rereading
}
