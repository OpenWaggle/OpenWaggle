import type { SessionSummary } from '@shared/types/session'
import { useEffect } from 'react'
import { Button } from '@/shared/ui/Button'
import type { SidebarSessionActions } from '../model'
import { SidebarScroller } from './SidebarScroller'
import { SidebarSearchResultRow } from './SidebarSearchResultRow'

/** The list's side of the Search field's combobox. */
export interface SidebarSearchListbox {
  readonly id: string
  readonly optionId: (sessionId: string) => string
  /** The row the field's arrows or the pointer last highlighted. */
  readonly highlightedId: string | null
  /**
   * An arrow key moved the highlight, so its row is scrolled into view. A row the pointer is over
   * is already in view; scrolling for it would move the list under the pointer, which highlights
   * another row and scrolls again.
   */
  readonly keepHighlightInView: boolean
  readonly onHighlight: (sessionId: string) => void
}

interface SidebarSearchResultsProps {
  readonly results: readonly SessionSummary[]
  readonly listbox: SidebarSearchListbox
  readonly activeSessionId: string | null
  readonly displayProjectName: (projectPath: string) => string
  readonly sessionActions: SidebarSessionActions
  /** More Host pages match; read the next one near the end of the list. */
  readonly paging: { readonly hasMore: boolean; readonly loadMore: () => void }
}

/** Where a result lives: its project's display name, or "Chat" with no project (ADR 0076). */
function placeLabel(session: SessionSummary, displayProjectName: (path: string) => string) {
  return session.projectPath === null ? 'Chat' : displayProjectName(session.projectPath)
}

/**
 * Sidebar search's list, which takes the place of the sections while a query or a State chip is
 * set (ADR 0093, decisions 11 and 12). It takes their height and scrolls inside itself; the next
 * Host page is read near its end during text search.
 *
 * The rows are the `listbox` of the Search field's combobox. Focus stays in the field, which moves
 * the highlight, so this list only keeps a row its arrows highlighted in view.
 */
export function SidebarSearchResults({
  results,
  listbox,
  activeSessionId,
  displayProjectName,
  sessionActions,
  paging,
}: SidebarSearchResultsProps) {
  const { optionId, highlightedId, onHighlight, keepHighlightInView } = listbox
  const highlightedOptionId = highlightedId === null ? null : optionId(highlightedId)
  useEffect(() => {
    if (highlightedOptionId === null || !keepHighlightInView) return
    document.getElementById(highlightedOptionId)?.scrollIntoView({ block: 'nearest' })
  }, [highlightedOptionId, keepHighlightInView])

  return (
    <section
      aria-label="Search results"
      data-qa="sidebar-search-results"
      className="flex min-h-0 flex-1 flex-col"
    >
      <SidebarScroller className="min-h-0 flex-1 px-1.5 pb-3" onNearEnd={paging.loadMore}>
        <div id={listbox.id} role="listbox" aria-label="Sessions" className="flex flex-col gap-px">
          {results.map((session) => {
            const id = String(session.id)
            return (
              <SidebarSearchResultRow
                key={id}
                session={session}
                optionId={optionId(id)}
                highlighted={id === highlightedId}
                current={id === activeSessionId}
                placeLabel={placeLabel(session, displayProjectName)}
                actions={sessionActions}
                onHighlight={() => onHighlight(id)}
              />
            )
          })}
        </div>
        {/* Always mounted: a live region only announces changes once it is in the tree. */}
        <output
          className={
            results.length === 0 ? 'block px-2.5 py-1.5 text-xs text-text-tertiary' : 'sr-only'
          }
        >
          {results.length === 0 ? 'No sessions match' : ''}
        </output>
        {paging.hasMore ? (
          <div className="pt-1">
            <Button
              type="button"
              variant="unstyled"
              onClick={() => paging.loadMore()}
              className="min-h-8 w-full rounded-md px-2.5 text-left text-xs font-medium text-accent hover:bg-bg-hover"
            >
              Load more sessions
            </Button>
          </div>
        ) : null}
      </SidebarScroller>
    </section>
  )
}
