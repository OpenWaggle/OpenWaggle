import { QueryClientContext, queryOptions } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { useContext, useEffect } from 'react'
import type { useChatPanelSections } from '@/features/chat/hooks'
import type { SessionResourceBrowserTarget } from '@/features/session-summary'
import { queryKeys } from '@/queries/query-keys'
import { api } from '@/shared/lib/ipc'
import { useUIStore } from '@/shell'
import { EXTENSION_SIDE_PANEL_ROUTE_PANEL } from '@/shell/ui-store'
import type { ChatRightSidebarRouteActions } from './-chat-route-surface'
import {
  coordinateChangeRequestPanel,
  coordinateDiffPanel,
  coordinateExtensionPanel,
  coordinateHivePanel,
  coordinateResourcesPanel,
  coordinateSessionTreePanel,
  coordinateWorkspaceFilePanel,
} from './-right-sidebar-coordination'
import type { ChatExtensionSidePanelTarget, ChatRouteSearch } from './-route-search'

const WORKSPACE_FILE_PREFETCH_STALE_TIME_MS = 30_000

function workspaceFilePrefetchOptions(workingPath: string, relativePath: string) {
  return queryOptions({
    queryKey: queryKeys.workspaceFile(workingPath, relativePath),
    staleTime: WORKSPACE_FILE_PREFETCH_STALE_TIME_MS,
    queryFn: async () => {
      const file = await api.readWorkspaceFile(workingPath, relativePath)
      if (!('previewKind' in file)) throw new Error(file.message)
      return file
    },
  })
}

export function useChatWorkspaceFilePrefetch(
  workingPath: string | null,
  preloadSidebar: () => void,
) {
  const queryClient = useContext(QueryClientContext)
  return (relativePath: string) => {
    preloadSidebar()
    if (!queryClient || !workingPath || !relativePath) return
    void queryClient.query(workspaceFilePrefetchOptions(workingPath, relativePath)).catch(() => {
      // Missing or unreadable files are surfaced by WorkspaceFilePane if the user clicks through.
    })
  }
}

export function useChatRouteSurfaceActions(
  sections: ReturnType<typeof useChatPanelSections>,
  rightSidebarActions: ChatRightSidebarRouteActions,
) {
  const setLastRightSidebarPanel = useUIStore((state) => state.setLastRightSidebarPanel)
  const chatCommandRequest = useUIStore((state) => state.chatCommandRequest)
  const clearChatCommandRequest = useUIStore((state) => state.clearChatCommandRequest)

  useEffect(() => {
    if (!chatCommandRequest) return
    if (chatCommandRequest.command === 'fork-session') sections.composer.onOpenForkSelector()
    else sections.composer.onCloneToNewSession()
    clearChatCommandRequest(chatCommandRequest.id)
  }, [chatCommandRequest, clearChatCommandRequest, sections.composer])

  function handleDiffOpenChange(open: boolean) {
    coordinateDiffPanel(open)
    setLastRightSidebarPanel('diff')
    rightSidebarActions.onDiffOpenChange(open)
  }

  function handleChangeRequestOpenChange(open: boolean, url?: string) {
    coordinateChangeRequestPanel(open)
    setLastRightSidebarPanel('change-request')
    rightSidebarActions.onChangeRequestOpenChange?.(open, url)
  }

  function handleSessionTreeOpenChange(open: boolean) {
    coordinateSessionTreePanel(open)
    setLastRightSidebarPanel('session-tree')
    rightSidebarActions.onSessionTreeOpenChange(open)
  }

  function handleHiveOpenChange(open: boolean) {
    coordinateHivePanel(open)
    setLastRightSidebarPanel('hive')
    rightSidebarActions.onHiveOpenChange(open)
  }

  function handleResourcesTargetChange(target: SessionResourceBrowserTarget | null) {
    coordinateResourcesPanel(target !== null)
    if (target) setLastRightSidebarPanel('resources')
    rightSidebarActions.onResourcesTargetChange(target)
  }

  function handleExtensionSidePanelOpenChange(open: boolean, target: ChatExtensionSidePanelTarget) {
    const routeTarget = {
      extensionId: target.extensionId,
      sidePanelId: target.sidePanelId,
      ...(target.packagePath ? { packagePath: target.packagePath } : {}),
      ...(target.contentHash ? { contentHash: target.contentHash } : {}),
    }
    coordinateExtensionPanel(open, routeTarget)
    setLastRightSidebarPanel({ kind: 'extension-side-panel', ...routeTarget })
    rightSidebarActions.onExtensionSidePanelOpenChange(open, routeTarget)
  }

  function handleWorkspaceFileOpenChange(
    open: boolean,
    target?: {
      readonly path: string
      readonly line?: number | null
      readonly replace?: boolean
    },
  ) {
    coordinateWorkspaceFilePanel(open, target)
    setLastRightSidebarPanel('file')
    rightSidebarActions.onWorkspaceFileOpenChange(open, target)
  }

  return {
    handleChangeRequestOpenChange,
    handleDiffOpenChange,
    handleExtensionSidePanelOpenChange,
    handleResourcesTargetChange,
    handleSessionTreeOpenChange,
    handleHiveOpenChange,
    handleWorkspaceFileOpenChange,
  }
}

function useSessionWorkspaceFileOpen(sessionId: string) {
  const navigate = useNavigate()
  return (
    open: boolean,
    target?: { readonly path: string; readonly line?: number | null; readonly replace?: boolean },
  ) => {
    const panel: ChatRouteSearch['panel'] = open ? 'file' : undefined
    void navigate({
      to: '/sessions/$sessionId',
      params: { sessionId },
      ...(target?.replace ? { replace: true } : {}),
      search: (previous: ChatRouteSearch) => ({
        ...previous,
        diff: undefined,
        panel,
        filePath: open ? target?.path : undefined,
        fileLine: open ? (target?.line ?? undefined) : undefined,
        resourceId: undefined,
        resourceView: undefined,
        sidePanelExtensionId: undefined,
        sidePanelId: undefined,
        sidePanelPackagePath: undefined,
        sidePanelContentHash: undefined,
      }),
    })
  }
}

/**
 * The Session route's panel navigation, shared with the Session pop-out's chat. It lives beside
 * the welcome and Session routes' shared code, not in the Session route's view, so the pop-out's
 * import does not give that view a chunk of its own: one more request before every chat is ready.
 */
export function useChatSessionSidebarActions(sessionId: string) {
  const navigate = useNavigate()
  const setWorkspaceFileOpen = useSessionWorkspaceFileOpen(sessionId)

  function setChangeRequestOpen(open: boolean, url?: string) {
    const panel: ChatRouteSearch['panel'] = open && url ? 'change-request' : undefined
    void navigate({
      to: '/sessions/$sessionId',
      params: { sessionId },
      search: (previous: ChatRouteSearch) => ({
        ...previous,
        diff: undefined,
        panel,
        changeRequestUrl: panel ? url : undefined,
        changeRequestSessionId: panel ? sessionId : undefined,
        filePath: undefined,
        fileLine: undefined,
        resourceId: undefined,
        resourceView: undefined,
        sidePanelExtensionId: undefined,
        sidePanelId: undefined,
        sidePanelPackagePath: undefined,
        sidePanelContentHash: undefined,
      }),
    })
  }

  function setDiffOpen(open: boolean) {
    const panel: ChatRouteSearch['panel'] = open ? 'diff' : undefined
    void navigate({
      to: '/sessions/$sessionId',
      params: { sessionId },
      search: (previous: ChatRouteSearch) => ({
        ...previous,
        diff: undefined,
        panel,
        resourceId: undefined,
        resourceView: undefined,
        sidePanelExtensionId: undefined,
        sidePanelId: undefined,
        sidePanelPackagePath: undefined,
        sidePanelContentHash: undefined,
      }),
    })
  }

  function setSessionTreeOpen(open: boolean) {
    setExclusivePanel(open ? 'session-tree' : undefined)
  }

  function setHiveOpen(open: boolean) {
    setExclusivePanel(open ? 'hive' : undefined)
  }

  /** Swaps the route's panel, clearing every other panel's route state with it. */
  function setExclusivePanel(panel: ChatRouteSearch['panel']) {
    void navigate({
      to: '/sessions/$sessionId',
      params: { sessionId },
      search: (previous: ChatRouteSearch) => ({
        ...previous,
        diff: undefined,
        panel,
        resourceId: undefined,
        resourceView: undefined,
        sidePanelExtensionId: undefined,
        sidePanelId: undefined,
        sidePanelPackagePath: undefined,
        sidePanelContentHash: undefined,
      }),
    })
  }

  function setResourcesTarget(target: SessionResourceBrowserTarget | null) {
    const panel: ChatRouteSearch['panel'] = target ? 'resources' : undefined
    void navigate({
      to: '/sessions/$sessionId',
      params: { sessionId },
      search: (previous: ChatRouteSearch) => ({
        ...previous,
        diff: undefined,
        panel,
        resourceId: target?.resourceId,
        resourceView: target?.view,
        sidePanelExtensionId: undefined,
        sidePanelId: undefined,
        sidePanelPackagePath: undefined,
        sidePanelContentHash: undefined,
      }),
    })
  }

  function setExtensionSidePanelOpen(open: boolean, target: ChatExtensionSidePanelTarget) {
    const panel: ChatRouteSearch['panel'] = open ? EXTENSION_SIDE_PANEL_ROUTE_PANEL : undefined

    void navigate({
      to: '/sessions/$sessionId',
      params: { sessionId },
      search: (previous: ChatRouteSearch) => ({
        ...previous,
        diff: undefined,
        panel,
        resourceId: undefined,
        resourceView: undefined,
        sidePanelExtensionId: open ? target.extensionId : undefined,
        sidePanelId: open ? target.sidePanelId : undefined,
        sidePanelPackagePath: open ? target.packagePath : undefined,
        sidePanelContentHash: open ? target.contentHash : undefined,
      }),
    })
  }

  return {
    onChangeRequestOpenChange: setChangeRequestOpen,
    onDiffOpenChange: setDiffOpen,
    onExtensionSidePanelOpenChange: setExtensionSidePanelOpen,
    onResourcesTargetChange: setResourcesTarget,
    onSessionTreeOpenChange: setSessionTreeOpen,
    onHiveOpenChange: setHiveOpen,
    onWorkspaceFileOpenChange: setWorkspaceFileOpen,
  } satisfies ChatRightSidebarRouteActions
}
