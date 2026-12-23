import type { SessionSummary } from '@shared/types/session'
import { lazy, Suspense } from 'react'
import { loadSessionSummaryComponents } from '@/features/session-summary'
import { useSidebarChangeRequestStore } from '../state/sidebar-change-request-store'

/*
 * The change request read, glyphs and hover card load after the first paint (first-load budget),
 * with the Session Summary's components (`loadSessionSummaryComponents`): `Sidebar` mounts the
 * read, and by the time a row has a summary, its glyph is loaded too.
 */
export const LazySidebarChangeRequestReader = lazy(() =>
  loadSessionSummaryComponents().then((module) => ({
    default: module.SidebarChangeRequestReader,
  })),
)

const LazySessionChangeRequestGlyph = lazy(() =>
  loadSessionSummaryComponents().then((module) => ({ default: module.SessionChangeRequestGlyph })),
)

/**
 * A row's change request glyph (glossary: Linked change request); nothing for a Session with no
 * links, or before the sidebar's change request chunk has read.
 */
export function SessionRowChangeRequest({
  session,
  detailed,
}: {
  readonly session: SessionSummary
  readonly detailed: boolean
}) {
  const row = useSidebarChangeRequestStore((state) => state.rows.get(session.id))
  if (row === undefined) return null
  return (
    <Suspense fallback={null}>
      <LazySessionChangeRequestGlyph
        row={row}
        detailed={detailed}
        projectPath={session.projectPath}
      />
    </Suspense>
  )
}
