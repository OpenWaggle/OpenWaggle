import { useEffect, useRef } from 'react'
import { useProviderStore } from '@/features/providers/state'
import { usePreferencesStore } from '@/features/settings'
import { isPopOutWindow } from '@/shared/lib/window-role'
import { automaticModels } from '../lib/first-run-model'
import { updateEnabledModels } from '../state/enabled-models-writes'
import { useFirstRunStore } from '../state/first-run-store'

/**
 * Turns on a connected provider's starting models when no enabled model can run, wherever the
 * provider was connected: the first-run dialog, Settings › Connections after skipping it, a key in
 * the environment or the `pi` CLI (docs/specs/first-run-onboarding.md). Once per provider, so
 * models the person turns off stay off. Mount once, at the app root of the main window.
 */
export function useAutomaticModels() {
  const done = useFirstRunStore((state) => state.autoEnabledProviders)
  const recordAutoEnabled = useFirstRunStore((state) => state.recordAutoEnabled)
  const providerModels = useProviderStore((state) => state.providerModels)
  const catalogReady = useProviderStore((state) => state.catalogHydrated && !state.isLoading)
  const settingsLoaded = usePreferencesStore((state) => state.isLoaded)
  const enabledModels = usePreferencesStore((state) => state.settings.enabledModels)

  const next =
    catalogReady && settingsLoaded && !isPopOutWindow()
      ? automaticModels(providerModels, enabledModels, done)
      : null

  /** Providers this window already tried, so a failed write is not retried in a loop. */
  const attempted = useRef(new Set<string>())

  // Turning a model on writes the person's settings, an outside system.
  useEffect(() => {
    if (!next || attempted.current.has(next.provider)) return
    attempted.current.add(next.provider)
    const added = next.modelIds
    void updateEnabledModels((current) => [...new Set([...current, ...added])]).then((saved) => {
      if (saved) recordAutoEnabled(next.provider)
    })
  }, [next, recordAutoEnabled])
}
