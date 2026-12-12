import { useEffect } from 'react'
import { useSessionPopOutStore } from '@/features/session-pop-out/state'
import { createRendererLogger } from '@/shared/lib/logger'
import { acquireBrowserPreviewOwner } from './browser-preview-owner-leases'
import { useUIStore } from './ui-store'

const logger = createRendererLogger('popped-out-browser-owner')

/**
 * While a Session is popped out, the main window keeps it a Browser preview owner, so the agent's
 * Browser preview tool keeps working for it (`docs/specs/session-pop-out.md`, "Hive"): the
 * previews it opens become that Session's tabs here, and are there when it comes back. The lease
 * follows the controller's state, also when this window starts while a Session is popped out, and
 * ends when the Session returns or its pop-out closes. A registration that fails says so, as the
 * main window's own does.
 */
export function usePoppedOutSessionBrowserOwner() {
  const sessionId = useSessionPopOutStore((state) => state.poppedOutSessionId)
  useEffect(() => {
    if (sessionId === null) return
    let active = true
    const lease = acquireBrowserPreviewOwner(String(sessionId))
    void lease.ready.catch((error: unknown) => {
      logger.warn('Could not keep the popped-out Session a Browser preview owner', {
        error: String(error),
      })
      if (!active) return
      useUIStore
        .getState()
        .showToast('Browser preview is unavailable for the popped-out session.', 'error')
    })
    return () => {
      active = false
      lease.release()
    }
  }, [sessionId])
}
