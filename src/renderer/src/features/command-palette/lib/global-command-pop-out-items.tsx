import type { Settings } from '@shared/types/settings'
import { PictureInPicture2 } from 'lucide-react'
import { formatShortcutBinding } from '@/shared/lib/shortcut-display'
import type { CommandPaletteItem } from '../model'

/**
 * Pop out the open Session (`docs/specs/session-pop-out.md`, decision 16). The palette is the main
 * window's, which never shows the popped-out Session, so the item only pops out. A new session
 * draft has no Session to pop out (decision 21).
 */
export function createPopOutCommandItems(input: {
  readonly sessionId: string | null
  readonly settings: Settings
  readonly finish: (action: () => void) => void
  readonly popOut: (sessionId: string) => void
}) {
  const { sessionId } = input
  if (sessionId === null) return [] satisfies CommandPaletteItem[]
  return [
    {
      id: 'pop-out-session',
      label: 'Pop out session',
      description: 'Move this session into a small window above other apps',
      icon: <PictureInPicture2 className="size-3.5" />,
      section: 'Session',
      trailing: formatShortcutBinding(input.settings.shortcutBindings['session.popOut']),
      action: () => input.finish(() => input.popOut(sessionId)),
    },
  ] satisfies CommandPaletteItem[]
}
