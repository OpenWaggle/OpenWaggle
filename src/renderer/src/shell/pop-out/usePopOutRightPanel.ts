import type { SessionId } from '@shared/types/brand'
import type { SessionOpenReveal } from '@shared/types/session-pop-out'
import { useRouter } from '@tanstack/react-router'
import { useEffect } from 'react'
import { returnPoppedOutSession } from '@/features/session-pop-out/lib'
import { registerRightPanelController } from '@/shared/lib/right-panel-surfaces'

/**
 * The pop-out's Right panel controller (`docs/specs/session-pop-out.md`, decision 7). The pop-out
 * has no Right panel and no Terminal, so a control that opens one without navigating (the
 * running-Workers link, the Summary's Hive, Scheduled and terminal items) gives the Session back
 * to the main window, which shows what was asked for once it has opened the Session. Without it
 * those controls would reach no controller and do nothing.
 */
export function usePopOutRightPanel(sessionId: SessionId) {
  const router = useRouter()
  useEffect(() => {
    const giveBack = (reveal: SessionOpenReveal) => {
      // Where the pop-out shows its Session: the branch and node, never a panel.
      const search = router.state.resolvedLocation?.searchStr ?? ''
      void returnPoppedOutSession(sessionId, search, reveal)
    }
    return registerRightPanelController({
      toggleSurface: (surface) => giveBack({ kind: 'surface', surface }),
      showSurface: (surface) => giveBack({ kind: 'surface', surface }),
      // The main window opens the Hive panel on the Session's Running Workers, as its header does.
      showRunningWorkers: () => giveBack({ kind: 'running-workers' }),
      togglePanel: () => giveBack({ kind: 'panel' }),
      // Nothing is open here to close.
      closePanel: () => {},
      toggleTerminal: () => giveBack({ kind: 'terminal' }),
    })
  }, [router, sessionId])
}
