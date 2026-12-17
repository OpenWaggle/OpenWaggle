import { useDesktopNotificationsMonitor } from '@/features/desktop-notifications'
import { useAutomaticWorktreeRemovalNotice } from '@/shell/useAutomaticWorktreeRemovalNotice'
import { useKeptWorktreeNotice } from '@/shell/useKeptWorktreeNotice'
import { useTitleModelRefusalNotice } from '@/shell/useTitleModelRefusalNotice'

/** The one-time notices the workspace shell shows from Host state. */
export function useShellNotices() {
  useTitleModelRefusalNotice()
  useAutomaticWorktreeRemovalNotice()
  useKeptWorktreeNotice()
  useDesktopNotificationsMonitor()
}
