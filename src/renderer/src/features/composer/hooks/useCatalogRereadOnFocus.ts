import type { SupportedModelId } from '@shared/types/llm'
import { useEffect } from 'react'
import { catalogModel, rereadProviderCatalog, useProviderStore } from '@/features/providers/state'
import { usePreferencesStore } from '@/features/settings/state'

/**
 * Whether the window's catalog is worth reading again: its last read failed, or it lacks the
 * composer's model or lists it unavailable. A healthy catalog is not read again.
 */
function catalogNeedsReread(
  state: ReturnType<typeof useProviderStore.getState>,
  model: SupportedModelId | null | undefined,
) {
  if (!state.catalogHydrated) return false
  if (state.loadError !== null) return true
  if (!model) return false
  return catalogModel(state.providerModels, model)?.available !== true
}

/**
 * Reads the catalog again when the window regains focus, while the catalog needs it. The catalog
 * is read once per window, so a read that failed, or one made before a sign-in in the other window
 * or the `pi` CLI, stayed until a reload: the composer showed its model as a raw id with "Loading
 * thinking capabilities". A focus read that misses the Host's cache builds a Pi runtime, so a
 * window whose catalog runs its model does not listen at all.
 */
export function useCatalogRereadOnFocus(model: SupportedModelId | null | undefined) {
  const needsReread = useProviderStore((state) => catalogNeedsReread(state, model))
  useEffect(() => {
    if (!needsReread) return
    const reread = () => void rereadProviderCatalog(usePreferencesStore.getState().settings)
    window.addEventListener('focus', reread)
    return () => window.removeEventListener('focus', reread)
  }, [needsReread])
}
