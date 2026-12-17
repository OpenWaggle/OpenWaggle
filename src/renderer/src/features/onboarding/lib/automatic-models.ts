import { useProviderStore } from '@/features/providers/state'
import { usePreferencesStore } from '@/features/settings'
import { updateEnabledModels } from '../state/enabled-models-writes'
import type { FirstRunStoreHandle } from '../state/first-run-store'
import { automaticModels } from './first-run-model'

/**
 * Turns on the starting models of the most likely connected provider when no enabled model can
 * run (docs/specs/first-run-onboarding.md), at most once per provider in this window
 * (`attempted`), and records the provider only after the write succeeded.
 */
export function applyAutomaticModels(store: FirstRunStoreHandle, attempted: Set<string>) {
  const next = automaticModels(
    useProviderStore.getState().providerModels,
    usePreferencesStore.getState().settings.enabledModels,
    store.getState().autoEnabledProviders,
  )
  if (!next || attempted.has(next.provider)) return
  attempted.add(next.provider)
  const added = next.modelIds
  void updateEnabledModels((current) => [...new Set([...current, ...added])]).then((saved) => {
    if (saved) store.getState().recordAutoEnabled(next.provider)
  })
}
