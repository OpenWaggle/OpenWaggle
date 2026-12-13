import { ScrollToBottomButton } from '@/features/chat/components'
import { RIGHT_PANEL_NEEDS_FIRST_MESSAGE } from '@/shared/lib/right-panel-catalog'
import { Button } from '@/shared/ui/Button'
import type { SessionTreePanelContent as SessionTreePanelContentModel } from '../model'
import { SessionTreeRows } from './SessionTreeRows'

interface SessionTreePanelContentProps {
  readonly content: SessionTreePanelContentModel
  /** A Session is open, so its tree is on its way; with none, the panel cannot apply yet. */
  readonly sessionOpen: boolean
}

/**
 * The panel with no tree to show. A Session switch opens a remembered Session Tree at once (#547),
 * so it says why it is empty rather than painting a blank panel.
 */
function MissingSessionTree({
  loadFailure,
  sessionOpen,
  onRetryLoad,
}: {
  readonly loadFailure: string | null
  readonly sessionOpen: boolean
  readonly onRetryLoad: () => void
}) {
  if (loadFailure !== null) {
    return (
      <div className="px-2 py-6 text-center text-xs text-text-tertiary">
        <div role="alert">
          <p>Could not load the Session Tree.</p>
          <p className="mt-1 break-words">{loadFailure}</p>
        </div>
        <Button variant="unstyled" onClick={onRetryLoad} className="mt-2 text-xs text-accent">
          Retry Session Tree
        </Button>
      </div>
    )
  }
  return sessionOpen ? (
    <output
      aria-label="Loading Session Tree"
      className="block px-2 py-6 text-center text-xs text-text-tertiary"
    >
      Loading Session Tree…
    </output>
  ) : (
    <div className="px-2 py-6 text-center text-xs text-text-tertiary">
      {RIGHT_PANEL_NEEDS_FIRST_MESSAGE}
    </div>
  )
}

function EmptySessionTreeMessage({ searchActive }: { readonly searchActive: boolean }) {
  return (
    <div className="px-2 py-6 text-center text-xs text-text-tertiary">
      {searchActive ? 'No nodes match this search.' : 'No nodes match this filter.'}
    </div>
  )
}

export function SessionTreePanelContent({ content, sessionOpen }: SessionTreePanelContentProps) {
  const {
    loadFailure,
    onRetryLoad,
    onScrollToTreeBottom,
    onTreeScroll,
    rowActions,
    rowRefs: rowElements,
    scrollContainerRef: scrollContainer,
    searchActive,
    showTreeScrollToBottom,
    tree,
    treeRowsRef: treeRows,
    view,
  } = content

  return (
    <div className="relative min-h-0 flex-1">
      <div ref={scrollContainer} className="h-full overflow-y-auto p-2" onScroll={onTreeScroll}>
        {!tree ? (
          <MissingSessionTree
            loadFailure={loadFailure}
            sessionOpen={sessionOpen}
            onRetryLoad={onRetryLoad}
          />
        ) : view?.visibleRows.length === 0 ? (
          <EmptySessionTreeMessage searchActive={searchActive} />
        ) : view ? (
          <div ref={treeRows}>
            <SessionTreeRows actions={rowActions} refs={{ rowRefs: rowElements }} view={view} />
          </div>
        ) : null}
      </div>
      <ScrollToBottomButton visible={showTreeScrollToBottom} onClick={onScrollToTreeBottom} />
    </div>
  )
}
