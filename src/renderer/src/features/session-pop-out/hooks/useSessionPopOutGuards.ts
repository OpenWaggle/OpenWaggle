import { useEffect, useLayoutEffect } from 'react'
import { api } from '@/shared/lib/ipc'
import { installMainWindowStoreGuard } from '../lib/main-window-guards'
import { receiveReturnedSessionDrafts } from '../lib/session-drafts'
import { loadSessionPopOutState } from '../state/session-pop-out-store'

/**
 * The main window follows which Session is popped out and keeps that Session out of its chat
 * store. A layout effect, so the guard is in place before any child's effect selects a Session.
 * It takes the drafts a closed pop-out gave back as it starts and whenever more come back.
 */
export function useMainWindowSessionPopOut() {
  useLayoutEffect(() => {
    void loadSessionPopOutState()
    return installMainWindowStoreGuard()
  }, [])
  useEffect(() => {
    void receiveReturnedSessionDrafts()
    return api.onSessionPopOutDraftsReturned(() => void receiveReturnedSessionDrafts())
  }, [])
}
