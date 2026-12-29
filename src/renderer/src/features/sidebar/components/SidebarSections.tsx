import { useId } from 'react'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import {
  SIDEBAR_SQUEEZED_MIN_ROWS,
  sidebarChatRowPx,
  sidebarSessionRowPx,
} from '../constants/sidebar-layout'
import type { useSidebarController } from '../hooks/useSidebarController'
import { useSidebarSectionLayout } from '../hooks/useSidebarSectionLayout'
import type {
  SidebarBranchActions,
  SidebarProjectActions,
  SidebarProjectRenderState,
  SidebarSessionActions,
} from '../model'
import { CHATS_HEIGHT_STORED_MAX_PX } from '../state/sidebar-view-fields'
import { useSidebarViewStore } from '../state/sidebar-view-store'
import { SidebarChatsResizeHandle } from './SidebarChatsResizeHandle'
import { SidebarChatsSection } from './SidebarChatsSection'
import { SidebarProjectsHeader, SidebarToolbar } from './SidebarNavigation'
import { SidebarPagesSection } from './SidebarPagesSection'
import { SidebarPinnedSection } from './SidebarPinnedSection'
import { SidebarProjectList } from './SidebarProjectList'
import { SidebarScroller } from './SidebarScroller'
import type { SidebarSearchFieldModel } from './SidebarSearchBox'
import { type SidebarSearchListbox, SidebarSearchResults } from './SidebarSearchResults'

type SidebarController = ReturnType<typeof useSidebarController>

interface SidebarSectionActions {
  readonly project: SidebarProjectActions
  readonly session: SidebarSessionActions
  readonly branch: SidebarBranchActions
}

interface SidebarSectionsProps {
  readonly controller: SidebarController
  readonly actions: SidebarSectionActions
  readonly renderState: SidebarProjectRenderState
  readonly search: {
    readonly field: SidebarSearchFieldModel
    readonly listbox: SidebarSearchListbox
  }
}

/**
 * The sidebar's sections between the title bar and Settings (ADR 0093): Pages on top, then the
 * single-line Search + New session + Open project folder toolbar, then either the ranked Search
 * results or Pinned, Projects and Chats in the person's order.
 *
 * Each list keeps its own height and scrolls inside itself; Projects takes the spare height, and
 * `useSidebarSectionLayout` decides how much the others take by the short-window rule. Folded
 * Projects gives the spare height to Chats, which then has no handle; the height dragged before
 * stays stored for when Projects unfolds.
 *
 * This element takes the sidebar's spare height (`flex-1 min-h-0`) whatever it holds, which is
 * what makes measuring it safe: the sections it sizes cannot change the height it reports.
 */
export function SidebarSections({
  controller,
  actions,
  renderState,
  search,
}: SidebarSectionsProps) {
  const sectionOrder = useSidebarViewStore((state) => state.sectionOrder)
  const chatsHeightPx = useSidebarViewStore((state) => state.chatsHeightPx)
  const setChatsHeightPx = useSidebarViewStore((state) => state.setChatsHeightPx)
  const rowDensity = useSidebarViewStore((state) => state.rowDensity)
  // Each section's rows at the height that section draws them (`oneline` | `compact` | `card`).
  const rowPx = {
    pinned: sidebarSessionRowPx(rowDensity.pinned),
    chats: sidebarChatRowPx(rowDensity.chats),
    projects: sidebarSessionRowPx(rowDensity.projects),
  }
  const projectsFolded = useSidebarViewStore((state) => state.projectsFolded)
  // Folded Projects hides its "Load more sessions" row, so Chats draws one, counted as a row.
  const chatsLoadMore =
    projectsFolded && controller.hasMoreSessions ? controller.loadMoreSessions : null
  const chatCount =
    controller.sessionGroups.chats.length +
    controller.sessionGroups.chatParallelWaggleGroups.length +
    (controller.draftChat ? 1 : 0) +
    (chatsLoadMore === null ? 0 : 1)
  const { ref, layout } = useSidebarSectionLayout(
    { pinned: controller.pinnedRows.length, chats: chatCount },
    rowPx,
  )
  const active = {
    sessionId: renderState.activeSessionId ? String(renderState.activeSessionId) : null,
    hiveRootId: renderState.activeHiveRootId,
  }
  const minChatsPx = SIDEBAR_SQUEEZED_MIN_ROWS * rowPx.chats
  const projects = (
    <SidebarProjectsSection
      key="projects"
      controller={controller}
      actions={actions}
      renderState={renderState}
    />
  )
  const handle = layout.chatsResizable ? (
    <SidebarChatsResizeHandle
      key="chats-resize"
      order={sectionOrder}
      heightPx={chatsHeightPx}
      minPx={minChatsPx}
      maxPx={layout.chatsHeightLimitPx ?? CHATS_HEIGHT_STORED_MAX_PX}
      rowPx={rowPx.chats}
      onResize={setChatsHeightPx}
    />
  ) : null
  const chats = (
    <SidebarChatsSection
      key="chats"
      chats={controller.sessionGroups.chats}
      parallelWaggleGroups={controller.sessionGroups.chatParallelWaggleGroups}
      draftChat={{
        open: controller.draftChat,
        current: renderState.draftCurrent,
        onSelect: controller.handleNewChat,
      }}
      active={active}
      workerAttentionOf={renderState.workerAttentionOf}
      sessionActions={actions.session}
      scroll={{
        maxHeightPx: layout.chatsBodyPx,
        onNearEnd: controller.loadMoreSessions,
        loadMore: chatsLoadMore,
      }}
    />
  )

  return (
    <div ref={ref} data-qa="sidebar-sections" className="flex min-h-0 flex-1 flex-col">
      <SidebarPagesSection layout={layout} />
      <SidebarToolbar
        search={search.field}
        onNewSession={controller.handleNewSession}
        onOpenProject={() => {
          void controller.handleOpenProject()
        }}
      />
      {/* While a query is set, one ranked list replaces only the session lists below the toolbar. */}
      {controller.search.active ? (
        <SidebarSearchResults
          results={controller.search.results}
          listbox={search.listbox}
          activeSessionId={active.sessionId}
          displayProjectName={controller.displayProjectName}
          sessionActions={actions.session}
          paging={{ hasMore: controller.search.hasMore, loadMore: controller.search.loadMore }}
        />
      ) : (
        <>
          <SidebarPinnedSection
            rows={controller.pinnedRows}
            active={active}
            visible={{ rows: layout.pinnedRows, rowPx: rowPx.pinned }}
            sort={{
              mode: controller.pinnedSortMode,
              menuOpen: controller.pinnedSortMenuOpen,
              onSetMenuOpen: controller.setPinnedSortMenuOpen,
              onSetMode: controller.setPinnedSortMode,
            }}
            displayProjectName={controller.displayProjectName}
            sessionActions={actions.session}
            workerAttentionOf={renderState.workerAttentionOf}
            onReorder={controller.handleReorderPinnedSession}
          />
          {sectionOrder === 'projects-first'
            ? [projects, handle, chats]
            : [chats, handle, projects]}
        </>
      )}
    </div>
  )
}

interface SidebarProjectsSectionProps {
  readonly controller: SidebarController
  readonly actions: SidebarSectionActions
  readonly renderState: SidebarProjectRenderState
}

/**
 * Projects: its heading, then the project groups, which take the spare height and scroll. Folded
 * by the person, it is its heading alone and takes no more height than that.
 */
function SidebarProjectsSection({ controller, actions, renderState }: SidebarProjectsSectionProps) {
  const folded = useSidebarViewStore((state) => state.projectsFolded)
  const setFolded = useSidebarViewStore((state) => state.setProjectsFolded)
  const listId = useId()
  return (
    <section
      aria-label="Projects"
      data-qa="sidebar-section-projects"
      className={cn('flex min-h-0 flex-col', folded ? 'shrink-0' : 'flex-1')}
    >
      <SidebarProjectsHeader
        projectCount={controller.sessionGroups.projects.length}
        fold={{ folded, onToggle: () => setFolded(!folded), controls: folded ? null : listId }}
        sortMenuOpen={controller.sortMenuOpen}
        sortMode={controller.sortMode}
        onSetSortMenuOpen={controller.setSortMenuOpen}
        onSetSortMode={controller.setSortMode}
      />
      {folded ? null : (
        <SidebarProjectsList
          listId={listId}
          controller={controller}
          actions={actions}
          renderState={renderState}
        />
      )}
    </section>
  )
}

function SidebarProjectsList({
  listId,
  controller,
  actions,
  renderState,
}: SidebarProjectsSectionProps & { readonly listId: string }) {
  return (
    <SidebarScroller
      id={listId}
      className="min-h-0 flex-1 pb-3"
      onNearEnd={controller.loadMoreSessions}
    >
      <SidebarProjectList
        sessionGroups={controller.sessionGroups}
        projectRollUp={controller.projectRollUp}
        renderState={renderState}
        displayProjectName={controller.displayProjectName}
        projectActions={actions.project}
        sessionActions={actions.session}
        branchActions={actions.branch}
      />
      {controller.hasMoreSessions ? (
        <SidebarLoadMoreButton loadMore={controller.loadMoreSessions} />
      ) : null}
    </SidebarScroller>
  )
}

function SidebarLoadMoreButton({ loadMore }: { readonly loadMore: () => void }) {
  return (
    <div className="px-2 pt-1">
      <Button
        type="button"
        variant="unstyled"
        onClick={() => loadMore()}
        className="min-h-8 w-full rounded-md px-2 text-left text-xs font-medium text-accent hover:bg-bg-hover"
      >
        Load more sessions
      </Button>
    </div>
  )
}
