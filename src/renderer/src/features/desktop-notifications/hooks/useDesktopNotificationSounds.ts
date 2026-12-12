import { useEffect } from 'react'
import { api } from '@/shared/lib/ipc'
import { createRendererLogger } from '@/shared/lib/logger'
import { playNotificationSound } from '../lib/notification-sounds'

const logger = createRendererLogger('desktop-notifications')

/**
 * Plays the Notification sound the desktop app asks this window for. It asks one renderer window
 * per notification (`desktop-notification-audience.ts`), so a sound is never heard twice.
 */
export function useDesktopNotificationSounds() {
  useEffect(
    () =>
      api.onDesktopNotificationSound(({ sound }) => {
        void playNotificationSound(sound).catch((error: unknown) =>
          logger.warn('Could not play a Notification sound', {
            error: error instanceof Error ? error.message : String(error),
          }),
        )
      }),
    [],
  )
}
