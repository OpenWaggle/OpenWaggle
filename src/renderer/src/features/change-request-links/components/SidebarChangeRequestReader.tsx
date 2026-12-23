import type { SessionSummary } from '@shared/types/session'
import { useEffect } from 'react'
import { useSidebarChangeRequestStore } from '@/features/sidebar/state'
import { useLinkedChangeRequestSummaries } from '@/queries/linked-change-requests'
import { useSidebarChangeRequestHost } from '../lib/sidebar-change-request-open'

/**
 * The sidebar's one read of change request glyphs, for every listed Session at once, kept current
 * by the Host's `session-change-requests-changed` event. `Sidebar` loads it with the Session
 * Summary's components, so the pull request queries and what the hover card does with a request
 * cost the first load nothing; rows read the result from the store.
 */
export function SidebarChangeRequestReader({
  sessions,
}: {
  readonly sessions: readonly SessionSummary[]
}) {
  const { rows, loaded } = useLinkedChangeRequestSummaries(sessions.map((session) => session.id))
  const host = useSidebarChangeRequestHost()
  const setRows = useSidebarChangeRequestStore((state) => state.setRows)
  useEffect(() => {
    // A new Session or page changes the ids and starts a new read: the glyphs already shown stay
    // until it lands, rather than every row losing its glyph for the length of the read.
    if (loaded) setRows(rows, host)
  }, [loaded, rows, host, setRows])
  return null
}
