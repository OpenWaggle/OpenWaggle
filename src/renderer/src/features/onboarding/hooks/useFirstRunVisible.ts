import { useEffect } from 'react'
import { useSessionStore } from '@/features/sessions/state'
import { useFirstRunStore } from '../state/first-run-store'

/**
 * Whether the Welcome screen shows the first-run checklist (docs/specs/first-run-checklist.md):
 * only in a profile with no Sessions at all, once the catalog has been read, and never again once
 * the first Session exists or the person hid it. It stays in the first load, small, so the
 * checklist's own code loads only while the first run lasts.
 */
export function useFirstRunVisible() {
  const done = useFirstRunStore((state) => state.status === 'done')
  const finish = useFirstRunStore((state) => state.finish)
  const catalogLoaded = useSessionStore((state) => state.sessionCatalogLoaded)
  const hasSessions = useSessionStore(
    (state) => state.sessions.length > 0 || state.archivedSessions.length > 0,
  )

  // The first Session ends the first run, wherever it was started.
  useEffect(() => {
    if (catalogLoaded && hasSessions) finish()
  }, [catalogLoaded, hasSessions, finish])

  return !done && catalogLoaded && !hasSessions
}
