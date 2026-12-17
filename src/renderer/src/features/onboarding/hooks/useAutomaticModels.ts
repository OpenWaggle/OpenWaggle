import type { ProviderInfo } from '@shared/types/llm'
import { useEffect } from 'react'
import { useProviderStore } from '@/features/providers/state'
import { usePreferencesStore } from '@/features/settings'
import { isPopOutWindow } from '@/shared/lib/window-role'
import { loadFirstRunChunk } from '../components/load-first-run-chunk'
import { useFirstRunStore } from '../state/first-run-store'

/**
 * Whether the automatic rule may have work: no enabled model can run, and a connected provider was
 * not done. A superset of `automaticModels` (lib/first-run-model.ts), written out here because the
 * rule loads with the first-run chunk only then; a profile with a working model loads nothing.
 */
export function mayNeedAutomaticModels(
  providers: readonly ProviderInfo[],
  enabledModels: readonly string[],
  done: readonly string[],
) {
  const enabled = new Set(enabledModels)
  const doneProviders = new Set(done)
  let pending = false
  for (const provider of providers) {
    for (const model of provider.models) {
      if (!model.available) continue
      if (enabled.has(model.id)) return false
      pending ||= provider.auth.configured && !doneProviders.has(provider.provider)
    }
  }
  return pending
}

/** Watches the catalog and the settings for as long as it runs. */
function watchAutomaticModels() {
  const attempted = new Set<string>()
  let stopped = false
  const check = () => {
    const catalog = useProviderStore.getState()
    const preferences = usePreferencesStore.getState()
    if (
      catalog.catalogHydrated &&
      !catalog.isLoading &&
      preferences.isLoaded &&
      !isPopOutWindow() &&
      mayNeedAutomaticModels(
        catalog.providerModels,
        preferences.settings.enabledModels,
        useFirstRunStore.getState().autoEnabledProviders,
      )
    ) {
      // The import is cached after the first load. A failed one goes to the window's error
      // reporting (the console), not a logger, which would cost every launch about 100 bytes, and
      // is tried again on the next change.
      loadFirstRunChunk().then((chunk) => {
        if (!stopped) chunk.applyAutomaticModels(useFirstRunStore, attempted)
      }, reportError)
    }
  }
  // Not the first-run store: its done providers only grow, which never gives the rule work.
  const stopCatalog = useProviderStore.subscribe(check)
  const stopSettings = usePreferencesStore.subscribe(check)
  check()
  return () => {
    stopped = true
    stopCatalog()
    stopSettings()
  }
}

/**
 * Turns on a connected provider's starting models when no enabled model can run, wherever the
 * provider was connected: the first-run dialog, Settings › Connections after skipping it, a key in
 * the environment or the `pi` CLI (docs/specs/first-run-onboarding.md). Once per provider, so
 * models the person turns off stay off. Mount once, at the app root of the main window.
 */
export function useAutomaticModels() {
  // The compiler would only cache the empty list, which React compares element by element anyway;
  // this hook runs in every launch, so it stays as small as written.
  'use no memo'
  // Turning a model on writes the person's settings, an outside system.
  useEffect(watchAutomaticModels, [])
}
