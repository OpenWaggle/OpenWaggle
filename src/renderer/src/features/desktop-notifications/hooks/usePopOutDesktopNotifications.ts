import { useDesktopNotificationSounds } from './useDesktopNotificationSounds'
import { useDesktopNotificationViewing } from './useDesktopNotificationViewing'

/**
 * A Session pop-out's side of Desktop notifications (`docs/specs/session-pop-out.md`): it reports
 * the Session it shows, for the focus rule, and plays a sound it is asked to. The main window keeps
 * the rest: Scheduled task clicks and the macOS-blocked notice, which writes a setting.
 */
export function usePopOutDesktopNotifications() {
  useDesktopNotificationViewing()
  useDesktopNotificationSounds()
}
