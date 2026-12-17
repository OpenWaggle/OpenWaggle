import { usePreferencesStore } from '@/features/settings'
import { createRendererLogger } from '@/shared/lib/logger'

const logger = createRendererLogger('onboarding/enabled-models')

/** The window's enabled-model writes, one after another. */
let writes = Promise.resolve()

/**
 * Queues a write of the enabled models, computed from the settings the last write left, so quick
 * clicks never undo each other. Resolves whether it succeeded; a failure is logged.
 */
export function updateEnabledModels(update: (current: readonly string[]) => string[]) {
  const write = writes
    .then(() => {
      const preferences = usePreferencesStore.getState()
      return preferences.setEnabledModels(update(preferences.settings.enabledModels))
    })
    .then(
      () => true,
      (error: unknown) => {
        logger.warn('Failed to change the enabled models', { error: String(error) })
        return false
      },
    )
  writes = write.then(() => undefined)
  return write
}
