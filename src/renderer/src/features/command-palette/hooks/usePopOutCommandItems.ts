import { SessionId } from '@shared/types/brand'
import type { Settings } from '@shared/types/settings'
import { usePopOutSession } from '@/features/session-pop-out'
import { createPopOutCommandItems } from '../lib/global-command-pop-out-items'

/** The palette's Pop out item for the viewed Session, on the header button's path. */
export function usePopOutCommandItems(
  sessionId: string | null,
  settings: Settings,
  finish: (action: () => void) => void,
) {
  const popOut = usePopOutSession()
  return createPopOutCommandItems({
    sessionId,
    settings,
    finish,
    popOut: (id) => void popOut(SessionId(id)),
  })
}
