import { SessionId } from '@shared/types/brand'
import type { SessionSummary } from '@shared/types/session'
import { useEffect, useMemo } from 'react'
import { SIDEBAR_LINKED_SESSIONS_KEY, useSidebarChangeRequestStore } from '@/features/sidebar/state'
import { mainWindowStorage } from '@/shared/lib/main-window-storage'
import { useLinkedChangeRequestSummaries } from '@/queries/linked-change-requests'
import { useLinkedIssueSummaries } from '@/queries/linked-issues'
import { useSidebarChangeRequestHost } from '../lib/sidebar-change-request-open'
import { QuietBoundary } from './QuietBoundary'

const ID_SEPARATOR = '\n'

/**
 * The listed Sessions' ids, in list order, as one array that keeps its identity while they stay
 * the same: the Sidebar builds a new Session list on every render, and the read's key is derived
 * from this array once per id list (`summaryIds`).
 */
function useListedIds(sessions: readonly SessionSummary[]) {
  const key = sessions.map((session) => session.id).join(ID_SEPARATOR)
  return useMemo(() => (key === '' ? [] : key.split(ID_SEPARATOR).map(SessionId)), [key])
}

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
  return (
    <QuietBoundary>
      <ChangeRequestReads sessions={sessions} />
    </QuietBoundary>
  )
}

function ChangeRequestReads({ sessions }: { readonly sessions: readonly SessionSummary[] }) {
  const listedIds = useListedIds(sessions)
  const { rows, loaded, failed } = useLinkedChangeRequestSummaries(listedIds)
  const issueSummaries = useLinkedIssueSummaries(listedIds)
  const host = useSidebarChangeRequestHost()
  const setRows = useSidebarChangeRequestStore((state) => state.setRows)
  const setIssueRows = useSidebarChangeRequestStore((state) => state.setIssueRows)
  useEffect(() => {
    if (issueSummaries.loaded) setIssueRows(issueSummaries.rows)
  }, [issueSummaries.loaded, issueSummaries.rows, setIssueRows])
  useEffect(() => {
    // A read that failed draws no glyph, so the rows give back the places kept for them.
    if (failed) useSidebarChangeRequestStore.setState({ linked: null })
    // A new Session or page changes the ids and starts a new read: the glyphs already shown stay
    // until it lands, rather than every row losing its glyph for the length of the read.
    if (!loaded) return
    setRows(rows, host)
    const allLinked = new Set<string>([...rows.keys(), ...issueSummaries.rows.keys()])
    // The next launch keeps these rows' glyph places from its first paint (`linked`).
    mainWindowStorage().setItem(SIDEBAR_LINKED_SESSIONS_KEY, [...allLinked].join('\n'))
  }, [loaded, failed, rows, issueSummaries.rows, host, setRows])
  return null
}
