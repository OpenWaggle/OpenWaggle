import { SessionId } from '@shared/types/brand'
import { lazy, Suspense, useId } from 'react'
import { useSessionStatusStore } from '@/features/sessions/state'
import { useLeavingRowFocus } from '@/shared/hooks/useLeavingRowFocus'
import { cn } from '@/shared/lib/cn'
import { SIDEBAR_LAYOUT } from '../constants/sidebar-layout'
import { useSessionGitIndicators } from '../hooks/useSessionGitIndicators'
import { useSidebarController } from '../hooks/useSidebarController'
import { useSidebarSearchNavigation } from '../hooks/useSidebarSearchNavigation'
import { queenWorkerAttention } from '../lib/worker-attention'
import { useSidebarChangeRequestStore } from '../state/sidebar-change-request-store'
import { useSidebarViewStore } from '../state/sidebar-view-store'
import { LazySidebarChangeRequestReader } from './SessionRowChangeRequest'
import { SidebarPrimaryActions, SidebarSettingsButton } from './SidebarNavigation'
import { SidebarSearchResults } from './SidebarSearchResults'
import { SidebarSections } from './SidebarSections'
import { SidebarStatusChips } from './SidebarStatusChips'
import { SidebarTitleBar } from './SidebarTitleBar'

const LazySidebarAutoArchiveMergedRunner = lazy(() =>
  import('./SidebarAutoArchiveMergedRunner').then((module) => ({
    default: module.SidebarAutoArchiveMergedRunner,
  })),
)

/** A Session row's title, which opens it: an Archive there would archive the next one on Enter. */
function sessionRowTitle(row: Element) {
  return row.querySelector<HTMLElement>('[data-qa="sidebar-row-title-line"] button')
}

/** The Session row a branch row belongs to: its main branch's menu archives the whole Session. */
function sessionRowOfBranch(element: Element) {
  return element.closest('[data-sidebar-session-group]')?.querySelector('[data-session-id]') ?? null
}

export function Sidebar() {
  const controller = useSidebarController()
  // Each row shows its own working tree, so load status for every listed session's
  // working path (de-duplicated: local-mode sessions in one project share a tree).
  useSessionGitIndicators(controller.listedSessions)
  const autoArchiveMerged = useSidebarViewStore((state) => state.rowDisplayPrefs.autoArchiveMerged)
  const hasChangeRequests = useSidebarChangeRequestStore((state) => state.rows.size > 0)
  const standaloneSessions =
    autoArchiveMerged && hasChangeRequests
      ? [
          ...controller.sessionGroups.projects.flatMap((group) => group.sessions),
          ...controller.sessionGroups.chats,
        ]
      : null
  const markUnread = useSessionStatusStore((state) => state.markUnread)
  const sidebarHidden = !controller.sidebarOpen || controller.activeView === 'settings'
  // A Sidebar page fills the main area, so its row is the current one and no Session row is.
  const onPage = controller.activeView === 'page'
  const renderState = {
    activeBranchId: controller.activeBranchId,
    activeSessionId: onPage ? null : controller.activeSessionId,
    activeHiveRootId: onPage ? null : controller.activeHiveRootId,
    activeSessionTree: controller.matchingActiveSessionTree,
    isProjectCollapsed: controller.isProjectCollapsed,
    draftBranch: controller.draftBranch,
    draftSessionProjectPath: controller.draftSessionProjectPath,
    draftCurrent: !onPage,
    projectPath: controller.projectPath,
    workerAttentionOf: (queenId: string) =>
      queenWorkerAttention(controller.workerAttentionByQueen, queenId),
    stateOf: controller.stateOf,
    isOnSidebarPage: controller.isOnSidebarPage,
  }
  const actions = buildSidebarActions(controller, markUnread)
  const search = useSidebarSearchList(controller)
  // An archived or deleted Session leaves its section at the click, with the focus it held.
  const focus = useLeavingRowFocus<HTMLDivElement>({
    rows: '[data-session-id]',
    rowOf: sessionRowOfBranch,
    controlOf: sessionRowTitle,
    fallback: (list) =>
      list?.querySelector<HTMLElement>('[data-qa="sidebar-sections"] button') ?? null,
  })

  return (
    // inert alone: aria-hidden too warned when the sidebar hid around a focused button (#356).
    <div
      inert={sidebarHidden ? true : undefined}
      className={cn(
        'shrink-0 overflow-hidden transition-[width] duration-200 ease-out',
        sidebarHidden ? 'w-0' : SIDEBAR_LAYOUT.WIDTH_CLASS,
        sidebarHidden && 'pointer-events-none',
      )}
    >
      <nav
        aria-label="Sidebar"
        /*
         * Typography is set here, not inherited. #root runs at 16px with 0.006em tracking,
         * which the prototype does not have, so every inherited size and every letter gap
         * inside the sidebar was wrong before this.
         */
        className={`flex h-full ${SIDEBAR_LAYOUT.WIDTH_CLASS} shrink-0 flex-col justify-between border-r border-border bg-bg-secondary text-sm leading-normal tracking-normal`}
      >
        {/* The whole sidebar never scrolls: each section scrolls inside itself (ADR 0093). */}
        <div {...focus} className="flex min-h-0 flex-1 flex-col">
          <SidebarTitleBar isFullscreen={controller.isFullscreen} />
          <SidebarPrimaryActions
            onNewSession={controller.handleNewSession}
            onNewChat={controller.handleNewChat}
            search={search.field}
          />
          {/* While a query or a chip is set, one ranked list takes the sections' place (ADR 0093). */}
          {controller.search.active ? (
            <SidebarSearchResults
              results={controller.search.results}
              listbox={search.listbox}
              activeSessionId={
                renderState.activeSessionId ? String(renderState.activeSessionId) : null
              }
              displayProjectName={controller.displayProjectName}
              sessionActions={actions.session}
              paging={{ hasMore: controller.search.hasMore, loadMore: controller.search.loadMore }}
            />
          ) : (
            <SidebarSections controller={controller} actions={actions} renderState={renderState} />
          )}
        </div>
        <SidebarStatusChips
          counts={controller.chipCounts}
          activeState={controller.search.state}
          onToggle={controller.search.toggleState}
        />
        <SidebarSettingsButton onOpenSettings={controller.handleOpenSettings} />
      </nav>
      {/* One read of every listed row's change request glyph, not one per row. */}
      <Suspense fallback={null}>
        <LazySidebarChangeRequestReader sessions={controller.listedSessions} />
      </Suspense>
      {standaloneSessions !== null ? (
        <Suspense fallback={null}>
          <LazySidebarAutoArchiveMergedRunner
            listedSessions={standaloneSessions}
            stateOf={controller.stateOf}
            workerAttentionOf={(queenId: string) =>
              queenWorkerAttention(controller.workerAttentionByQueen, queenId)
            }
            activeSessionId={
              controller.activeSessionId === null ? null : String(controller.activeSessionId)
            }
            activeHiveRootId={controller.activeHiveRootId}
          />
        </Suspense>
      ) : null}
    </div>
  )
}

/**
 * Wire the Search field to the search list as a combobox: the list's DOM ids, and the highlight
 * the field's arrows move while focus stays in the field.
 */
function useSidebarSearchList(controller: ReturnType<typeof useSidebarController>) {
  const { search } = controller
  const listboxId = useId()
  const optionId = (sessionId: string) => `${listboxId}-option-${encodeURIComponent(sessionId)}`
  const navigation = useSidebarSearchNavigation({
    searchKey: search.key,
    resultIds: search.results.map((session) => String(session.id)),
    onOpen: (id) => controller.handleSelectSession(SessionId(id)),
  })
  return {
    listbox: {
      id: listboxId,
      optionId,
      highlightedId: navigation.highlightedId,
      keepHighlightInView: navigation.highlightedByKey,
      onHighlight: navigation.highlightId,
    },
    field: {
      value: search.query,
      onChange: search.setQuery,
      stateActive: search.state !== null,
      combobox: {
        listboxId,
        activeOptionId:
          navigation.highlightedId === null ? null : optionId(navigation.highlightedId),
        expanded: search.active,
        onListKey: navigation.handleListKey,
      },
    },
  }
}

/**
 * Group the controller's handlers into the three action objects the tree consumes.
 *
 * Extracted from the component so it holds layout only. These are pure wiring: the controller
 * owns behaviour, this only names it for the components that call it.
 */
function buildSidebarActions(
  controller: ReturnType<typeof useSidebarController>,
  markUnread: (id: SessionId) => void,
) {
  return {
    project: {
      newSession(nextProjectPath: string) {
        void controller.handleSelectProjectPath(nextProjectPath)
      },
      openInFinder: controller.handleOpenProjectInFinder,
      rename: controller.handleRenameProject,
      archiveSessions: controller.handleArchiveProjectSessions,
      remove: controller.handleRemoveProject,
      toggleCollapsed: controller.handleToggleProjectCollapsed,
    },
    session: {
      select: controller.handleSelectSession,
      delete: controller.handleDeleteSession,
      archive: controller.handleArchiveSession,
      clone: controller.handleCloneSession,
      markUnread,
      togglePin: controller.handleTogglePinnedSession,
      popOut: controller.handlePopOutSession,
    },
    branch: {
      select: controller.handleSelectBranch,
      rename: controller.handleRenameBranch,
      archive: controller.handleArchiveBranch,
      toggle: controller.handleToggleBranches,
    },
  }
}
