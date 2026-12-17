import { useEffect } from 'react'
import { useSessionStore } from '@/features/sessions/state'
import { useFirstRunStore } from '../state/first-run-store'

/**
 * Whether the Welcome screen opens the first-run dialog (docs/specs/first-run-onboarding.md): only
 * in a profile with no Sessions at all, once the catalog has been read, and never again once the
 * first Session exists or the person closed it. It stays in the first load, small, so the dialog's
 * own code loads only while the first run lasts.
 */
export function useFirstRunVisible() {
  const done = useFirstRunStore((state) => state.status === 'done')
  // Undefined until the catalog has been read, then whether it holds a Session, active or archived.
  const hasSessions = useSessionStore(sessionsSeen)
  // The first Session ends the first run, wherever it was started. After every render: it only
  // reads the store, and finishing twice changes nothing.
  useEffect(finishOnceSessionsExist)
  return !done && hasSessions === false
}

function sessionsSeen(state: ReturnType<typeof useSessionStore.getState>) {
  // `sessionCatalogLoaded` is never false: absent until the read, then true.
  return state.sessionCatalogLoaded && state.sessions.length + state.archivedSessions.length > 0
}

function finishOnceSessionsExist() {
  if (sessionsSeen(useSessionStore.getState())) useFirstRunStore.getState().finish()
}
