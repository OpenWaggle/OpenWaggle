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
import { SidebarProjectsHeader } from './SidebarNavigation'
import { SidebarPagesSection } from './SidebarPagesSection'
import { SidebarPinnedSection } from './SidebarPinnedSection'
import { SidebarProjectList } from './SidebarProjectList'
import { SidebarScroller } from './SidebarScroller'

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
}

/**
 * The sidebar's sections between the action rows and the State strip (ADR 0090): Pages, Pinned,
 * then Projects and Chats in the person's order. Each keeps its own height and scrolls inside
 * itself; Projects takes the spare height, and `useSidebarSectionLayout` decides how much the
 * others take, by the short-window rule.
 *
 * This element takes the sidebar's spare height (`flex-1 min-h-0`) whatever it holds, which is
 * what makes measuring it safe: the sections it sizes cannot change the height it reports.
 */
export function SidebarSections({ controller, actions, renderState }: SidebarSectionsProps) {
  const sectionOrder = useSidebarViewStore((state) => state.sectionOrder)
  const chatsHeightPx = useSidebarViewStore((state) => state.chatsHeightPx)
  const setChatsHeightPx = useSidebarViewStore((state) => state.setChatsHeightPx)
  const detailedRows = useSidebarViewStore((state) => state.detailedRows)
  // Each section's rows at the height that section draws them, one line or two.
  const rowPx = {
    pinned: sidebarSessionRowPx(detailedRows.pinned),
    chats: sidebarChatRowPx(detailedRows.chats),
    projects: sidebarSessionRowPx(detailedRows.projects),
  }
  const chatCount = controller.sessionGroups.chats.length + (controller.draftChat ? 1 : 0)
  const { ref, layout } = useSidebarSectionLayout(
    { pinned: controller.pinnedRows.length, chats: chatCount },
    rowPx,
  )
  const active = {
    sessionId: controller.activeSessionId ? String(controller.activeSessionId) : null,
    hiveRootId: controller.activeHiveRootId,
  }
  const minChatsPx = SIDEBAR_SQUEEZED_MIN_ROWS * rowPx.chats

  // Keyed, so swapping the order moves the sections rather than remounting them.
  const projects = (
    <SidebarProjectsSection
      key="projects"
      controller={controller}
      actions={actions}
      renderState={renderState}
    />
  )
  const handle = (
    <SidebarChatsResizeHandle
      key="chats-resize"
      order={sectionOrder}
      heightPx={chatsHeightPx}
      minPx={minChatsPx}
      // Before the sidebar is measured there is no room to keep, only the stored bound.
      maxPx={layout.chatsHeightLimitPx ?? CHATS_HEIGHT_STORED_MAX_PX}
      rowPx={rowPx.chats}
      onResize={setChatsHeightPx}
    />
  )
  const chats = (
    <SidebarChatsSection
      key="chats"
      chats={controller.sessionGroups.chats}
      draftChat={{ open: controller.draftChat, onSelect: controller.handleNewChat }}
      narrowed={controller.narrowed}
      active={active}
      workerAttentionOf={renderState.workerAttentionOf}
      sessionActions={actions.session}
      scroll={{ maxHeightPx: layout.chatsBodyPx, onNearEnd: controller.loadMoreVisibleSessions }}
    />
  )

  return (
    <div ref={ref} data-qa="sidebar-sections" className="flex min-h-0 flex-1 flex-col">
      <SidebarPagesSection layout={layout} />
      <SidebarPinnedSection
        rows={controller.pinnedRows}
        active={active}
        visible={{ rows: layout.pinnedRows, rowPx: rowPx.pinned }}
        sort={{
          mode: controller.pinnedSortMode,
          menuOpen: controller.pinnedSortMenuOpen,
          onSetMenuOpen: controller.setPinnedSortMenuOpen,
          onSetMode: controller.setPinnedSortMode,
          // A narrowed list is not the list, so it cannot be reordered.
          reorderable: controller.filterState === null && controller.searchQuery.trim() === '',
        }}
        displayProjectName={controller.displayProjectName}
        sessionActions={actions.session}
        workerAttentionOf={renderState.workerAttentionOf}
        onReorder={controller.handleReorderPinnedSession}
      />
      {sectionOrder === 'projects-first' ? [projects, handle, chats] : [chats, handle, projects]}
    </div>
  )
}

/** Projects: its heading, then the project groups, which take the spare height and scroll. */
function SidebarProjectsSection({ controller, actions, renderState }: SidebarSectionsProps) {
  return (
    <section
      aria-label="Projects"
      data-qa="sidebar-section-projects"
      className="flex min-h-0 flex-1 flex-col"
    >
      <SidebarProjectsHeader
        projectCount={controller.sessionGroups.projects.length}
        sortMenuOpen={controller.sortMenuOpen}
        sortMode={controller.sortMode}
        onOpenProject={() => {
          void controller.handleOpenProject()
        }}
        onSetSortMenuOpen={controller.setSortMenuOpen}
        onSetSortMode={controller.setSortMode}
      />
      <SidebarScroller
        className="min-h-0 flex-1 pb-3"
        onNearEnd={controller.loadMoreVisibleSessions}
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
        {controller.hasMoreVisibleSessions ? (
          <SidebarLoadMoreButton loadMore={controller.loadMoreVisibleSessions} />
        ) : null}
      </SidebarScroller>
    </section>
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
