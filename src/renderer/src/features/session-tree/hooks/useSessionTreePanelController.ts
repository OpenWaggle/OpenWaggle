import type { SessionTreeNode, SessionWorkspace } from '@shared/types/session'
import { useDeferredValue, useReducer, useRef, useState } from 'react'
import { useChatStore } from '@/features/chat/state'
import { useSessionProjectPath } from '@/features/sessions/hooks'
import {
  treeWithPendingBranchChanges,
  useSessionBranchChangesStore,
  useSessionStore,
} from '@/features/sessions/state'
import { usePreferencesStore } from '@/features/settings/state'
import { formatDisplayPathsInText } from '@/shared/lib/display-path'
import { api } from '@/shared/lib/ipc'
import { useUIStore } from '@/shell/ui-store'
import { isSessionTreeFilterMode } from '../constants'
import type {
  SessionTreePanelProps,
  SessionTreeRow,
  SessionTreeRowActions,
  SessionTreePanelController,
} from '../model'
import { buildSessionTreePanelRows } from './session-tree-panel-rows'
import {
  INITIAL_SESSION_TREE_PANEL_STATE,
  sessionTreePanelReducer,
} from './session-tree-panel-state'
import { useSessionTreeFilterMode } from './useSessionTreeFilterMode'
import { useSessionTreeFocusSync } from './useSessionTreeFocusSync'
import { useSessionTreeKeyboardControls } from './useSessionTreeKeyboardControls'
import { useSessionTreeNodeSelection } from './useSessionTreeNodeSelection'
import { useSessionTreeScrollControls } from './useSessionTreeScrollControls'
import { useSessionTreeTextSearch } from './useSessionTreeTextSearch'

function isExpandedNode(node: SessionTreeNode, expandedNodeIds: readonly SessionTreeNode['id'][]) {
  return expandedNodeIds.some((expandedNodeId) => String(expandedNodeId) === String(node.id))
}

/**
 * The shown workspace when it is the routed Session's. Nothing clears the workspace on a Session
 * switch, so until the routed Session's read lands it still holds the previous Session's (#547).
 */
function routedWorkspace(workspace: SessionWorkspace | null, sessionId: string | null) {
  return workspace && sessionId !== null && String(workspace.tree.session.id) === sessionId
    ? workspace
    : null
}

/**
 * Why the routed Session's workspace could not be read, if its last read failed, with paths shown
 * as the user knows them, and a retry that reads it again.
 */
function useRoutedReadFailure(sessionId: string | null) {
  const failure = useSessionStore((state) =>
    state.workspaceReadFailure?.sessionId === sessionId ? state.workspaceReadFailure : null,
  )
  const projectPath = useSessionProjectPath()
  // A tree refresh after a failure reads the workspace again with the selection the route asked
  // for; a workspace refresh without one would read the default selection instead.
  const refreshSessionTree = useSessionStore((state) => state.refreshSessionTree)
  return {
    message: failure ? formatDisplayPathsInText(failure.message, [projectPath]) : null,
    retry: () => {
      if (failure) void refreshSessionTree(failure.sessionId)
    },
  }
}

export function useSessionTreePanelController(
  onClose: SessionTreePanelProps['onClose'],
  /** The Session the route shows, or null before the first message. */
  sessionId: string | null,
) {
  const [searchQuery, setSearchQuery] = useState('')
  const deferredSearchQuery = useDeferredValue(searchQuery)
  const [panelState, dispatchPanelState] = useReducer(
    sessionTreePanelReducer,
    INITIAL_SESSION_TREE_PANEL_STATE,
  )
  const rowRefs = useRef(new Map<string, HTMLButtonElement>())
  const treeRowsRef = useRef<HTMLDivElement>(null)
  const activeWorkspace = routedWorkspace(
    useSessionStore((state) => state.activeWorkspace),
    sessionId,
  )
  const readFailure = useRoutedReadFailure(sessionId)
  const draftBranch = useSessionStore((state) => state.draftBranch)
  const activeSession = useChatStore((state) => state.activeSession)
  const fallbackModel = usePreferencesStore((s) => s.settings.selectedModel)
  const showToast = useUIStore((state) => state.showToast)
  const tree = activeWorkspace?.tree ?? null
  // Branch archives and renames the Host has not settled show on the rows' badges from the click.
  const branchChanges = useSessionBranchChangesStore()
  const treeSessionModel =
    tree && activeSession?.id === tree.session.id
      ? (activeSession.executionModel ?? fallbackModel)
      : undefined
  const filter = useSessionTreeFilterMode(tree?.session.projectPath ?? null, showToast)
  const textMatchNodeIds = useSessionTreeTextSearch(tree, deferredSearchQuery)
  const rows = buildSessionTreePanelRows({
    tree,
    activeNodeId: activeWorkspace?.activeNodeId,
    ...(textMatchNodeIds === undefined ? {} : { textMatchNodeIds }),
    filterMode: filter.filterMode,
    searchQuery: deferredSearchQuery,
    focusIndex: panelState.focusIndex,
    expandedNodeIdsOverride: panelState.expandedNodeIdsOverride,
  })
  const scroll = useSessionTreeScrollControls()
  const selection = useSessionTreeNodeSelection({
    activeWorkspace,
    selectedModel: treeSessionModel,
    showToast,
    tree,
  })

  function persistExpandedNodeIds(
    sessionId: SessionTreeNode['sessionId'],
    nextExpandedNodeIds: readonly SessionTreeNode['id'][],
  ) {
    void api
      .updateSessionTreeUiState(sessionId, { expandedNodeIds: nextExpandedNodeIds })
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error)
        showToast(`Failed to save Session Tree state: ${message}`)
      })
  }

  function focusIndex(index: number) {
    dispatchPanelState({ type: 'set-focus-index', value: index })
  }

  function toggleNodeExpanded(row: SessionTreeRow) {
    if (!tree || !row.hasExpandableChildren) {
      return
    }

    const nextExpandedNodeIds = isExpandedNode(row.node, rows.expandedNodeIds)
      ? rows.expandedNodeIds.filter(
          (expandedNodeId) => String(expandedNodeId) !== String(row.node.id),
        )
      : [...rows.expandedNodeIds, row.node.id]

    dispatchPanelState({
      type: 'set-expanded-node-ids-override',
      value: { sessionId: tree.session.id, nodeIds: nextExpandedNodeIds },
    })
    persistExpandedNodeIds(tree.session.id, nextExpandedNodeIds)
  }

  const rowActions: SessionTreeRowActions = {
    focusIndex,
    selectNode: selection.selectNode,
    toggleNodeExpanded,
  }

  useSessionTreeFocusSync({
    clampedFocusIndex: rows.clampedFocusIndex,
    rowRefs,
    treeRowsRef,
    visibleNodes: rows.visibleNodes,
  })
  useSessionTreeKeyboardControls({
    clampedFocusIndex: rows.clampedFocusIndex,
    focusIndex: panelState.focusIndex,
    rowExpandedNodeIds: rows.rowExpandedNodeIds,
    visibleRows: rows.visibleRows,
    onClose,
    onFocusIndex: focusIndex,
    onSelectNode: selection.selectNode,
    onToggleNodeExpanded: toggleNodeExpanded,
  })

  const controller: SessionTreePanelController = {
    content: {
      rowActions,
      rowRefs,
      scrollContainerRef: scroll.scrollContainerRef,
      loadFailure: tree ? null : readFailure.message,
      onRetryLoad: readFailure.retry,
      searchActive: rows.searchActive,
      showTreeScrollToBottom: scroll.showTreeScrollToBottom,
      tree,
      treeRowsRef,
      view: tree
        ? {
            activeBranchId: activeWorkspace?.activeBranchId ?? null,
            activePathIds: rows.activePathIds,
            clampedFocusIndex: rows.clampedFocusIndex,
            draftBranch,
            rowExpandedNodeIds: rows.rowExpandedNodeIds,
            tree: treeWithPendingBranchChanges(tree, branchChanges),
            visibleRows: rows.visibleRows,
          }
        : null,
      onScrollToTreeBottom: scroll.scrollToTreeBottom,
      onTreeScroll: scroll.syncTreeScrollButtonVisibility,
    },
    filters: {
      filterMode: filter.filterMode,
      searchQuery,
      onFilterModeChange: (mode: string) => {
        if (isSessionTreeFilterMode(mode)) {
          filter.updateFilterMode(mode)
        }
      },
      onSearchQueryChange: setSearchQuery,
    },
    header: { onClose },
  }
  return controller
}
