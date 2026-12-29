import { type ComponentProps, lazy, Suspense } from 'react'
import { ChatPanelContent, ChatPrefetchWorkspaceFileProvider } from '@/features/chat/components'
import { useChatPanelSections } from '@/features/chat/hooks'
import { useExtensionSidePanelContributions } from '@/features/extensions'
import {
  DEFAULT_SESSION_RESOURCE_BROWSER_TARGET,
  type SessionResourceBrowserTarget,
} from '@/features/session-summary'
import { terminalOwnerContext } from '@/features/terminal'
import { useRightPanelMaximizeStore } from '@/shared/lib/right-panel-maximize'
import { routePanelScopeKey } from '@/shared/lib/route-panel-request'
import { PanelErrorBoundary } from '@/shared/ui/PanelErrorBoundary'
import { RightSidebarLayout } from '@/shared/ui/RightSidebarLayout'
import {
  RightSidebarAutoFocusContext,
  usePanelAutoFocusAllowed,
} from '@/shared/ui/right-sidebar-auto-focus'
import { RIGHT_PANEL_SIZING } from '@/shared/ui/right-sidebar-sizing-presets'
import { CHAT_MIN_WIDTH, type RightSidebarPanel, useRightSidebarClaim, useUIStore } from '@/shell'
import { useChatRouteEffects } from './-chat-route-effects'
import {
  useChatRouteSurfaceActions,
  useChatWorkspaceFilePrefetch,
} from './-chat-route-surface-actions'
import { chatRoutePanelRequestKey, useRoutePanelClaim } from './-right-sidebar-coordination'
import { isExtensionRightSidebarPanel, resolveChatRightSidebarPanel } from './-right-sidebar-panel'
import type { ChatExtensionSidePanelTarget } from './-route-search'

// The Session pop-out takes the Session route's panel navigation from here, not from the actions
// module: reaching this module too keeps the welcome route, the Session route and the pop-out on
// one chunk of route code, where a pop-out that reached only part of it split it in two (one more
// request before every chat is ready).
export { useChatSessionSidebarActions } from './-chat-route-surface-actions'

// The route's right sidebar (diff, files, Hive, Session tree, resources, change requests,
// extension panels) renders only while it is open (renderer-load B8). Preloading on hover/press
// avoids React's 300 ms Suspense fallback throttle on click without moving it into startup.
function loadChatRouteSidebar() {
  return import('./-chat-route-sidebar').then((module) => ({ default: module.ChatRouteSidebar }))
}

const LazyChatRouteSidebar = lazy(loadChatRouteSidebar)

function preloadChatRouteSidebar() {
  void loadChatRouteSidebar().catch(() => undefined)
}

function ChatRouteSidebarSlot({
  input,
}: {
  readonly input: ComponentProps<typeof LazyChatRouteSidebar>['input']
}) {
  // One boundary holds every route panel, so a caught error belongs to the panel and Session that
  // threw it: whatever the route shows next starts without it.
  return (
    <PanelErrorBoundary
      name="Session sidebar"
      className="size-full"
      resetKey={JSON.stringify([input.workspace.sessionId, input.panel, input.rightSidebar])}
    >
      <Suspense
        fallback={
          <output
            aria-label="Loading"
            className="flex size-full items-center justify-center bg-diff-bg text-sm text-text-tertiary"
            aria-live="polite"
          >
            Loading…
          </output>
        }
      >
        <LazyChatRouteSidebar input={input} />
      </Suspense>
    </PanelErrorBoundary>
  )
}

const OVERFLOW_TOLERANCE_PX = 0.5
/** Route panels share the Right panel's one width and narrow-window rule (ADR 0043). */
const RIGHT_SIDEBAR_SIZING = RIGHT_PANEL_SIZING

export interface ChatRouteWorkspaceState {
  readonly branchId: string | null
  readonly nodeId: string | null
  readonly sessionId: string | null
}

export interface ChatRightSidebarRouteState {
  readonly changeRequestUrl?: string | null
  readonly diffOpen: boolean
  readonly extensionSidePanel: ChatExtensionSidePanelTarget | null
  readonly resourcesTarget: SessionResourceBrowserTarget | null
  readonly sessionTreeOpen: boolean
  readonly hiveOpen: boolean
  readonly workspaceFile: {
    readonly path: string
    readonly line: number | null
    /** The folder the file is in when it is not the Session's own (a moved Chat's, ADR 0076). */
    readonly root?: string | null
  } | null
}

export interface WorkspaceFileOpenTarget {
  readonly path: string
  readonly line?: number | null
  readonly replace?: boolean
}

export interface ChatRightSidebarRouteActions {
  readonly onChangeRequestOpenChange?: (open: boolean, url?: string) => void
  readonly onDiffOpenChange: (open: boolean) => void
  readonly onExtensionSidePanelOpenChange: (
    open: boolean,
    target: ChatExtensionSidePanelTarget,
  ) => void
  readonly onResourcesTargetChange: (target: SessionResourceBrowserTarget | null) => void
  readonly onSessionTreeOpenChange: (open: boolean) => void
  readonly onHiveOpenChange: (open: boolean) => void
  readonly onWorkspaceFileOpenChange: (open: boolean, target?: WorkspaceFileOpenTarget) => void
}

export interface ChatRouteSurfaceHandlers {
  readonly handleChangeRequestOpenChange: (open: boolean, url?: string) => void
  readonly handleDiffOpenChange: (open: boolean) => void
  readonly handleExtensionSidePanelOpenChange: (
    open: boolean,
    target: ChatExtensionSidePanelTarget,
  ) => void
  readonly handleResourcesTargetChange: (target: SessionResourceBrowserTarget | null) => void
  readonly handleSessionTreeOpenChange: (open: boolean) => void
  readonly handleHiveOpenChange: (open: boolean) => void
  readonly handleWorkspaceFileOpenChange: (open: boolean, target?: WorkspaceFileOpenTarget) => void
}

interface ChatRouteSurfaceProps {
  readonly workspace: ChatRouteWorkspaceState
  readonly rightSidebar: ChatRightSidebarRouteState
  readonly rightSidebarActions: ChatRightSidebarRouteActions
}

function shouldAcceptDiffWidth(input: {
  readonly nextWidth: number
  readonly panel: HTMLDivElement
  readonly root: HTMLDivElement
  readonly sidebar: HTMLDivElement
}) {
  const previousPanelWidth = input.panel.style.width
  const previousSidebarWidth = input.sidebar.style.width
  input.panel.style.setProperty('width', `${String(input.nextWidth)}px`)
  input.sidebar.style.setProperty('width', `${String(input.nextWidth)}px`)

  const mainWidth = input.root.clientWidth - input.nextWidth
  const composerForm = input.root.querySelector<HTMLElement>('[data-chat-composer-form="true"]')
  const composerFits = composerForm
    ? composerForm.scrollWidth <= composerForm.clientWidth + OVERFLOW_TOLERANCE_PX
    : true
  const accepted = mainWidth >= CHAT_MIN_WIDTH && composerFits

  restoreInlineWidth(input.panel, previousPanelWidth)
  restoreInlineWidth(input.sidebar, previousSidebarWidth)
  return accepted
}

function restoreInlineWidth(element: HTMLElement, previousWidth: string) {
  if (previousWidth.length > 0) {
    element.style.setProperty('width', previousWidth)
    return
  }
  element.style.removeProperty('width')
}

/** Opens or closes the route panel the sidebar shows, through that panel's own route action. */
function changeRoutePanelOpen(
  open: boolean,
  panel: RightSidebarPanel,
  handlers: ChatRouteSurfaceHandlers,
  rightSidebar: ChatRightSidebarRouteState,
) {
  if (panel === 'change-request') {
    handlers.handleChangeRequestOpenChange(open, rightSidebar.changeRequestUrl ?? undefined)
    return
  }
  if (panel === 'diff') {
    handlers.handleDiffOpenChange(open)
    return
  }
  if (panel === 'file') {
    handlers.handleWorkspaceFileOpenChange(open)
    return
  }
  if (panel === 'resources') {
    handlers.handleResourcesTargetChange(open ? DEFAULT_SESSION_RESOURCE_BROWSER_TARGET : null)
    return
  }
  if (isExtensionRightSidebarPanel(panel)) {
    handlers.handleExtensionSidePanelOpenChange(open, panel)
    return
  }
  if (panel === 'hive') {
    handlers.handleHiveOpenChange(open)
    return
  }
  handlers.handleSessionTreeOpenChange(open)
}

export function ChatRouteSurface({
  workspace,
  rightSidebar,
  rightSidebarActions,
}: ChatRouteSurfaceProps) {
  const sections = useChatPanelSections()
  const prefetchWorkspaceFile = useChatWorkspaceFilePrefetch(
    sections.diff.workingPath,
    preloadChatRouteSidebar,
  )
  const lastRightSidebarPanel = useUIStore((state) => state.lastRightSidebarPanel)
  const handlers = useChatRouteSurfaceActions(sections, rightSidebarActions)
  const {
    handleChangeRequestOpenChange,
    handleDiffOpenChange,
    handleExtensionSidePanelOpenChange,
    handleResourcesTargetChange,
    handleSessionTreeOpenChange,
    handleWorkspaceFileOpenChange,
  } = handlers
  const renderedRightSidebarPanel = resolveChatRightSidebarPanel(
    rightSidebar,
    lastRightSidebarPanel,
  )
  const routePanelKey = chatRoutePanelRequestKey(rightSidebar, renderedRightSidebarPanel)
  // RightSidebarClaimProvider derives the same scope, so both name one Session or draft.
  const routePanelScope = routePanelScopeKey(
    workspace.sessionId,
    terminalOwnerContext(null, sections.diff.repositoryPath).ownerKey,
  )
  const routePanelOpen = useRoutePanelClaim(routePanelKey, routePanelScope)
  const panelAutoFocus = usePanelAutoFocusAllowed(routePanelScope, routePanelKey)
  const routePanelMaximized = useRightPanelMaximizeStore(
    (state) => state.target?.maximized === true,
  )
  const sidePanelQuery = useExtensionSidePanelContributions({
    enabled: isExtensionRightSidebarPanel(renderedRightSidebarPanel),
    projectPath: sections.diff.workingPath,
    sessionId: workspace.sessionId,
  })
  const { claim: rightSidebarClaim } = useRightSidebarClaim()
  const workspaceSidebarOpen =
    rightSidebarClaim?.kind === 'workspace' && rightSidebarClaim.ownerKey === routePanelScope
  const rightSidebarOpen = routePanelOpen || workspaceSidebarOpen
  const activePathNodeIds = new Set(
    sections.transcript.activePathNodeIds ??
      sections.transcript.messages.map((message) => message.metadata?.sessionNodeId ?? message.id),
  )

  useChatRouteEffects({
    branchId: workspace.branchId,
    diffOpen: rightSidebar.diffOpen,
    nodeId: workspace.nodeId,
    sessionId: workspace.sessionId,
  })

  return (
    <div
      className="flex min-h-0 min-w-0 flex-1 overflow-hidden"
      data-chat-route-session-id={workspace.sessionId ?? ''}
    >
      <PanelErrorBoundary name="Chat" className="flex min-w-0 flex-1 overflow-hidden">
        <RightSidebarLayout
          focusScopeKey={routePanelScope}
          maximized={routePanelMaximized}
          open={routePanelOpen}
          sizing={RIGHT_SIDEBAR_SIZING}
          onOpenChange={(open) =>
            changeRoutePanelOpen(open, renderedRightSidebarPanel, handlers, rightSidebar)
          }
          shouldAcceptWidth={shouldAcceptDiffWidth}
          sidebar={
            <RightSidebarAutoFocusContext value={panelAutoFocus}>
              <ChatRouteSidebarSlot
                input={{
                  activePathNodeIds,
                  handlers,
                  panel: renderedRightSidebarPanel,
                  rightSidebar,
                  rightSidebarOpen: routePanelOpen,
                  sections,
                  sidePanelQuery,
                  workspace,
                }}
              />
            </RightSidebarAutoFocusContext>
          }
        >
          <ChatPrefetchWorkspaceFileProvider onPrefetchWorkspaceFile={prefetchWorkspaceFile}>
            <ChatPanelContent
              sections={sections}
              rightSidebarOpen={rightSidebarOpen}
              onOpenDiff={() => handleDiffOpenChange(true)}
              onOpenChangeRequest={(url) => handleChangeRequestOpenChange(true, url)}
              onOpenResources={(target) => handleResourcesTargetChange(target)}
              onOpenSessionTree={() => handleSessionTreeOpenChange(true)}
              onOpenExtensionSidePanel={(target) =>
                handleExtensionSidePanelOpenChange(true, target)
              }
              onOpenWorkspaceFile={(path, line) => {
                prefetchWorkspaceFile(path)
                handleWorkspaceFileOpenChange(true, {
                  path,
                  ...(line === undefined ? {} : { line }),
                })
              }}
            />
          </ChatPrefetchWorkspaceFileProvider>
        </RightSidebarLayout>
      </PanelErrorBoundary>
    </div>
  )
}
