import type { SessionSummary } from '@shared/types/session'
import { type ComponentType, lazy, Suspense } from 'react'
import type { SessionChangeRequestGlyphProps } from '@/features/change-request-links/model'
import { loadSessionSummaryComponents } from '@/features/session-summary'
import { createRendererLogger } from '@/shared/lib/logger'
import { useSidebarChangeRequestStore } from '../state/sidebar-change-request-store'

const logger = createRendererLogger('sidebar')

/**
 * A chunk that fails to load (an update swapped the hashed renderer chunks) leaves the rows
 * without glyphs, and without the places kept for them, and says so in the log, rather than
 * throwing to the boundary above the Sidebar. The glyph and the read catch their own render
 * errors inside the chunk (`QuietBoundary`).
 */
function withoutGlyphs(error: unknown) {
  logger.warn('Change request glyphs did not load', { error: String(error) })
  useSidebarChangeRequestStore.setState({ linked: null })
  return { default: () => null }
}

/*
 * The change request read, glyphs and hover card load after the first paint (first-load budget),
 * with the Session Summary's components (`loadSessionSummaryComponents`): `Sidebar` mounts the
 * read, and by the time a row has a summary, its glyph is loaded too.
 */
export const LazySidebarChangeRequestReader = lazy<
  ComponentType<{ readonly sessions: readonly SessionSummary[] }>
>(() =>
  loadSessionSummaryComponents().then(
    (module) => ({ default: module.SidebarChangeRequestReader }),
    withoutGlyphs,
  ),
)

const LazySessionChangeRequestGlyph = lazy<ComponentType<SessionChangeRequestGlyphProps>>(() =>
  loadSessionSummaryComponents().then(
    (module) => ({ default: module.SessionChangeRequestGlyph }),
    withoutGlyphs,
  ),
)

/**
 * A row's change request glyph (glossary: Linked change request); nothing for a Session with no
 * links. Until the first read lands, a one-line row whose Session had a glyph last time keeps the
 * glyph's 20px place, so its time and title do not move when the glyph arrives. A detailed row's
 * glyph sits in the second line's tail, before the time, whose place it does not move.
 */
export function SessionRowChangeRequest({
  session,
  detailed,
}: {
  readonly session: SessionSummary
  readonly detailed: boolean
}) {
  // One per row and cheap to render: the compiler's cache would cost the first load more bytes
  // than it saves.
  'use no memo'
  const row = useSidebarChangeRequestStore((state) => state.rows.get(session.id) ?? null)
  const issueRow = useSidebarChangeRequestStore((state) => state.issueRows.get(session.id) ?? null)
  const reserved = useSidebarChangeRequestStore((state) => state.linked?.has(session.id))
  // Empty, so assistive technology passes over it.
  const place = detailed ? null : <span className="size-5" />
  if (row === null && issueRow === null) return reserved ? place : null
  return (
    <Suspense fallback={place}>
      <LazySessionChangeRequestGlyph
        row={row}
        issueRow={issueRow}
        detailed={detailed}
        projectPath={session.projectPath}
      />
    </Suspense>
  )
}
