import type { SessionSummary } from '@shared/types/session'
import { useEffect } from 'react'
import { useLinkedChangeRequestSummaries } from '@/queries/linked-change-requests'
import {
  type SidebarChangeRequestHost,
  useSidebarChangeRequestStore,
} from '../state/sidebar-change-request-store'

/**
 * The sidebar's one read of change request glyphs, for every listed Session at once, kept current
 * by the Host's `session-change-requests-changed` event. Loaded lazily by `Sidebar`, so the pull
 * request queries cost the first load nothing; rows read the result from the store.
 */
export function SidebarChangeRequestReader({
  sessions,
  host,
}: {
  readonly sessions: readonly SessionSummary[]
  readonly host: SidebarChangeRequestHost
}) {
  const { rows, loaded } = useLinkedChangeRequestSummaries(sessions.map((session) => session.id))
  const setRows = useSidebarChangeRequestStore((state) => state.setRows)
  useEffect(() => {
    // A new Session or page changes the ids and starts a new read: the glyphs already shown stay
    // until it lands, rather than every row losing its glyph for the length of the read.
    if (loaded) setRows(rows, host)
  }, [loaded, rows, host, setRows])
  return null
}
