import { match } from '@openwaggle/ts-match'
import { chatFolderOf } from '@shared/domain/chat-session'
import { type ComponentProps, lazy, Suspense } from 'react'
import { loadChangeRequestPanel } from '@/features/change-request-inspector'
import { loadChatDiffPane } from '@/features/chat/components'
import type { useChatPanelSections } from '@/features/chat/hooks'
import type { useExtensionSidePanelContributions } from '@/features/extensions'
import { ExtensionSidePanelSurface } from '@/features/extensions/components'
import { loadHivePanel } from '@/features/hive-panel/components'
import { DEFAULT_SESSION_RESOURCE_BROWSER_TARGET } from '@/features/session-summary'
import { SessionResourcesPanel } from '@/features/session-summary/components'
import { loadSessionTreePanel } from '@/features/session-tree/components'
import {
  WorkspaceFileNavigatorPanel,
  WorkspaceFilePanel,
} from '@/features/workspace-files/components'
import { type RightSidebarPanel, useSessionHiveMembership, useSessionLastFilePath } from '@/shell'
import type {
  ChatRightSidebarRouteState,
  ChatRouteSurfaceHandlers,
  ChatRouteWorkspaceState,
} from './-chat-route-surface'

const LazyChatDiffPane = lazy(loadChatDiffPane)
const LazySessionTreePanel = lazy(loadSessionTreePanel)
const LazyHivePanel = lazy(loadHivePanel)
const LazyChangeRequestPanel = lazy(loadChangeRequestPanel)

function SessionFileNavigator(
  props: Omit<ComponentProps<typeof WorkspaceFileNavigatorPanel>, 'revealPath'> & {
    readonly sessionId: string | null
  },
) {
  const { sessionId, ...panel } = props
  const revealPath = useSessionLastFilePath(sessionId)
  return <WorkspaceFileNavigatorPanel {...panel} revealPath={revealPath} />
}

/** What the panel being loaded is called, so its loading state never names another panel. */
function loadingPanelName(panel: RightSidebarPanel) {
  return match(panel)
    .with('session-tree', () => 'Session Tree')
    .with('hive', () => 'Hive')
    .with('resources', () => 'resources')
    .with('change-request', () => 'change request')
    .with('file', () => 'file')
    .with('diff', () => 'diff')
    .with({ kind: 'extension-side-panel' }, () => 'panel')
    .exhaustive()
}

function SidebarFallback({ panel }: { readonly panel: RightSidebarPanel }) {
  return (
    <output
      aria-label="Loading"
      className="flex size-full items-center justify-center bg-diff-bg text-sm text-text-tertiary"
      aria-live="polite"
    >
      Loading {loadingPanelName(panel)}…
    </output>
  )
}

interface ChatRouteSidebarInput {
  readonly activePathNodeIds: ReadonlySet<string>
  readonly handlers: ChatRouteSurfaceHandlers
  readonly panel: RightSidebarPanel
  readonly rightSidebar: ChatRightSidebarRouteState
  readonly rightSidebarOpen: boolean
  readonly sections: ReturnType<typeof useChatPanelSections>
  readonly sidePanelQuery: ReturnType<typeof useExtensionSidePanelContributions>
  readonly workspace: ChatRouteWorkspaceState
}

export function ChatRouteSidebar({ input }: { readonly input: ChatRouteSidebarInput }) {
  // The rail's rule (#547). The panel reads the route's Session and the rail `activeSessionId`,
  // which can differ for one commit during a switch.
  const membership = useSessionHiveMembership(input.workspace.sessionId)
  const sessionInHive = membership === 'unknown' ? null : membership === 'in-hive'
  return (
    <Suspense fallback={<SidebarFallback panel={input.panel} />}>
      {renderSidebarPanel(input, sessionInHive)}
    </Suspense>
  )
}

function renderSidebarPanel(input: ChatRouteSidebarInput, sessionInHive: boolean | null) {
  const { handlers, panel, rightSidebar, sections, workspace } = input
  // Files shows the Session's working tree, or a Chat's own folder (ADR 0076).
  const filesRoot = sections.diff.workingPath ?? chatFolderOf(sections.diff.session)
  const renderDiff = () => (
    <LazyChatDiffPane
      section={sections.diff}
      onClose={() => handlers.handleDiffOpenChange(false)}
      onOpenChangeRequest={(url) => handlers.handleChangeRequestOpenChange(true, url)}
    />
  )

  return match(panel)
    .with('change-request', () => (
      <LazyChangeRequestPanel
        sessionId={workspace.sessionId}
        workingPath={sections.diff.workingPath}
        requestUrl={rightSidebar.changeRequestUrl ?? null}
        open={input.rightSidebarOpen}
        onClose={() => handlers.handleChangeRequestOpenChange(false)}
        onSelectRequest={(url) => handlers.handleChangeRequestOpenChange(true, url)}
        onOpenDiff={() => handlers.handleDiffOpenChange(true)}
      />
    ))
    .with('session-tree', () => (
      <LazySessionTreePanel
        sessionId={workspace.sessionId}
        onClose={() => handlers.handleSessionTreeOpenChange(false)}
      />
    ))
    .with('hive', () => (
      <LazyHivePanel
        sessionId={workspace.sessionId}
        sessionInHive={sessionInHive}
        onClose={() => handlers.handleHiveOpenChange(false)}
      />
    ))
    .with('resources', () => (
      <SessionResourcesPanel
        sessionId={workspace.sessionId}
        activeBranchId={workspace.branchId}
        activePathNodeIds={input.activePathNodeIds}
        target={rightSidebar.resourcesTarget ?? DEFAULT_SESSION_RESOURCE_BROWSER_TARGET}
        onClose={() => handlers.handleResourcesTargetChange(null)}
        onTargetChange={handlers.handleResourcesTargetChange}
      />
    ))
    .with('file', () =>
      rightSidebar.workspaceFile?.path === '' ? (
        <SessionFileNavigator
          key={filesRoot ?? 'no-project'}
          sessionId={workspace.sessionId}
          projectPath={filesRoot}
          onClose={() => handlers.handleWorkspaceFileOpenChange(false)}
          onOpenFile={(path, line) =>
            handlers.handleWorkspaceFileOpenChange(true, {
              path,
              ...(line === undefined ? {} : { line }),
            })
          }
        />
      ) : rightSidebar.workspaceFile ? (
        <WorkspaceFilePanel
          key={rightSidebar.workspaceFile.root ?? filesRoot ?? 'no-project'}
          projectPath={rightSidebar.workspaceFile.root ?? filesRoot}
          relativePath={rightSidebar.workspaceFile.path}
          line={rightSidebar.workspaceFile.line}
          onClose={() => handlers.handleWorkspaceFileOpenChange(false)}
          onOpenFile={(path, line, options) =>
            handlers.handleWorkspaceFileOpenChange(true, {
              path,
              ...(line === undefined ? {} : { line }),
              ...(options?.replace ? { replace: true } : {}),
            })
          }
        />
      ) : (
        renderDiff()
      ),
    )
    .with({ kind: 'extension-side-panel' }, (extensionPanel) => (
      <ExtensionSidePanelSurface
        error={input.sidePanelQuery.error?.message ?? null}
        loading={input.sidePanelQuery.loading}
        onClose={() => handlers.handleExtensionSidePanelOpenChange(false, extensionPanel)}
        onRefresh={() => void input.sidePanelQuery.refetch()}
        projectPaths={input.sidePanelQuery.projectPaths}
        registry={input.sidePanelQuery.registry}
        target={extensionPanel}
      />
    ))
    .with('diff', renderDiff)
    .exhaustive()
}
