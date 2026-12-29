import { render } from '@testing-library/react'
import { Profiler, type ReactNode } from 'react'
import { type Mock, vi } from 'vitest'
import { Button } from '@/shared/ui/Button'
import { useRightSidebarAutoFocus } from '@/shared/ui/right-sidebar-auto-focus'
import type { RightSidebarPanel } from '@/shell'
import { ChatRouteSurface } from '../-chat-route-surface'

interface ShellState {
  readonly lastRightSidebarPanel: RightSidebarPanel
  readonly setLastRightSidebarPanel: (panel: RightSidebarPanel) => void
}

interface RouteSurfaceMocks {
  readonly setWorkingPath: (path: string | null) => void
  readonly workingPath: () => string | null
  readonly setLastPanel: (panel: RightSidebarPanel) => void
  readonly shellState: () => ShellState
  readonly setLastRightSidebarPanel: Mock<(panel: RightSidebarPanel) => void>
  readonly chatRouteEffects: Mock<() => void>
  readonly sidePanelRefetch: Mock<() => void>
  /** Holds the Session Tree chunk's load until the returned function releases it. */
  readonly holdSessionTreeLoad: () => () => void
}

const mocks = vi.hoisted(() => {
  let workingPath: string | null = '/repo'
  let lastRightSidebarPanel: RightSidebarPanel = 'diff'
  let sessionTreeLoad: Promise<void> = Promise.resolve()
  const setLastRightSidebarPanel = vi.fn((panel: RightSidebarPanel) => {
    lastRightSidebarPanel = panel
  })
  return {
    setWorkingPath: (path: string | null) => {
      workingPath = path
    },
    workingPath: () => workingPath,
    setLastPanel: (panel: RightSidebarPanel) => {
      lastRightSidebarPanel = panel
    },
    shellState: () => {
      const state: ShellState = { lastRightSidebarPanel, setLastRightSidebarPanel }
      return state
    },
    setLastRightSidebarPanel,
    chatRouteEffects: vi.fn<() => void>(),
    sidePanelRefetch: vi.fn<() => void>(),
    sessionTreeLoad: () => sessionTreeLoad,
    holdSessionTreeLoad: () => {
      let release = () => {}
      sessionTreeLoad = new Promise((resolve) => {
        release = resolve
      })
      return release
    },
  }
})

export const routeSurfaceMocks: RouteSurfaceMocks = mocks

// The chat sections read the whole transcript pipeline; the route only routes their props.
vi.mock('@/features/chat/hooks', () => ({
  useChatPanelSections: () => ({
    diff: {
      repositoryPath: mocks.workingPath(),
      workingPath: mocks.workingPath(),
      onSendMessage: vi.fn(),
    },
    transcript: { messages: [] },
  }),
}))

// The chat panel and lazy diff pane are heavy surfaces with their own tests; these expose the route's props.
vi.mock('@/features/chat/components', () => ({
  ChatPrefetchWorkspaceFileProvider: ({ children }: { readonly children: ReactNode }) => children,
  ChatPanelContent: ({
    onOpenSessionTree,
    rightSidebarOpen,
  }: {
    readonly onOpenSessionTree: () => void
    readonly rightSidebarOpen: boolean
  }) => (
    <main data-summary-suppressed={rightSidebarOpen}>
      Chat content
      <Button variant="unstyled" type="button" onClick={onOpenSessionTree}>
        Open tree
      </Button>
    </main>
  ),
  loadChatDiffPane: () =>
    Promise.resolve({
      default: ({ onClose }: { readonly onClose: () => void }) => (
        <aside>
          Diff pane
          <Button variant="unstyled" type="button" onClick={onClose}>
            Close diff
          </Button>
        </aside>
      ),
    }),
}))

// A lazily loaded heavy panel with its own tests; the stand-in exposes its close action.
vi.mock('@/features/session-tree/components', () => ({
  loadSessionTreePanel: () =>
    mocks.sessionTreeLoad().then(() => ({
      default: ({ onClose }: { readonly onClose: () => void }) => (
        <aside>
          Session Tree panel
          <Button variant="unstyled" type="button" onClick={onClose}>
            Close tree
          </Button>
        </aside>
      ),
    })),
}))

// A lazily loaded heavy panel with its own tests; the stand-in exposes its close action.
vi.mock('@/features/hive-panel/components', () => ({
  loadHivePanel: () =>
    Promise.resolve({
      default: ({ onClose }: { readonly onClose: () => void }) => (
        <aside>
          Hive panel
          <Button variant="unstyled" type="button" onClick={onClose}>
            Close Hive
          </Button>
        </aside>
      ),
    }),
}))

// The change-request inspector loads lazily with its own tests; the stand-in exposes its target.
vi.mock('@/features/change-request-inspector', () => ({
  loadChangeRequestPanel: () =>
    Promise.resolve({
      default: (props: { readonly requestUrl: string | null; readonly onClose: () => void }) => (
        <aside>
          Change request panel: {props.requestUrl}
          <Button variant="unstyled" type="button" onClick={props.onClose}>
            Close change request
          </Button>
        </aside>
      ),
    }),
}))

// The resources panel is another feature's surface; this exposes its target.
vi.mock('@/features/session-summary/components', () => ({
  SessionResourcesPanel: ({
    target,
    onClose,
    onTargetChange,
  }: {
    readonly target: { readonly view: 'sources' | 'outputs'; readonly resourceId?: string }
    readonly onClose: () => void
    readonly onTargetChange: (target: { readonly view: 'sources' | 'outputs' }) => void
  }) => (
    <aside>
      Session resources panel: {target.view}/{target.resourceId ?? 'all'}
      <Button variant="unstyled" type="button" onClick={() => onTargetChange({ view: 'sources' })}>
        Show sources
      </Button>
      <Button variant="unstyled" type="button" onClick={onClose}>
        Close resources
      </Button>
    </aside>
  ),
}))

// Extension side panels host extension iframes; the stand-in shows which panel the route opened
// and whether the route let it take focus.
vi.mock('@/features/extensions/components', () => ({
  ExtensionSidePanelSurface: ({
    target,
    onClose,
  }: {
    readonly target: { readonly extensionId: string; readonly sidePanelId: string }
    readonly onClose: () => void
  }) => (
    <aside data-auto-focus={useRightSidebarAutoFocus()}>
      Extension side panel {target.extensionId}/{target.sidePanelId}
      <Button variant="unstyled" type="button" onClick={onClose}>
        Close extension side panel
      </Button>
    </aside>
  ),
}))

// The contributions query needs the extension host; the route reads only its projectPaths.
vi.mock('@/features/extensions', () => ({
  useExtensionSidePanelContributions: () => ({
    error: null,
    loading: false,
    projectPaths: ['/repo'],
    refetch: mocks.sidePanelRefetch,
    registry: null,
  }),
}))

// The resizable layout measures the window; -route-surfaces reads open state from this stand-in.
vi.mock('@/shared/ui/RightSidebarLayout', () => ({
  RightSidebarLayout: ({
    children,
    open,
    onOpenChange,
    sidebar,
  }: {
    readonly children: React.ReactNode
    readonly open: boolean
    readonly onOpenChange: (open: boolean) => void
    readonly sidebar: React.ReactNode
  }) => (
    <section data-testid="route-right-sidebar-layout" data-open={open}>
      {children}
      {open ? (
        <>
          {sidebar}
          <Button variant="unstyled" type="button" onClick={() => onOpenChange(false)}>
            Close right sidebar
          </Button>
        </>
      ) : null}
    </section>
  ),
}))

// The '@/shell' barrel loads the whole app shell; -route-surfaces asserts the remembered panel here.
vi.mock('@/shell', async () => {
  const { useRightSidebarCoordinator } = await import('@/shared/lib/right-sidebar-coordinator')
  return {
    CHAT_MIN_WIDTH: 420,
    SETTINGS_TABS: ['general', 'waggle', 'extensions', 'mcp', 'archived', 'connections'] as const,
    useUIStore: <T,>(selector: (state: ShellState) => T) => selector(mocks.shellState()),
    useSessionHiveMembership: () => 'in-hive',
    // Outside WorkspaceShell the route reads the stored claim, as the real hook does.
    useRightSidebarClaim: () => ({
      claim: useRightSidebarCoordinator((state) => state.activeClaim),
      sessionScopeKey: null,
    }),
  }
})

// The route effects navigate and load Sessions; -chat-route-effects*.component.test.tsx cover them.
vi.mock('../-chat-route-effects', () => ({
  useChatRouteEffects: mocks.chatRouteEffects,
}))

type ChatRouteProps = Parameters<typeof ChatRouteSurface>[0]

function routeProps(
  workspace: ChatRouteProps['workspace'],
  rightSidebar: Partial<ChatRouteProps['rightSidebar']>,
  actions: Partial<ChatRouteProps['rightSidebarActions']>,
) {
  const rightSidebarActions: ChatRouteProps['rightSidebarActions'] = {
    onDiffOpenChange: vi.fn(),
    onExtensionSidePanelOpenChange: vi.fn(),
    onResourcesTargetChange: vi.fn(),
    onSessionTreeOpenChange: vi.fn(),
    onHiveOpenChange: vi.fn(),
    onWorkspaceFileOpenChange: vi.fn(),
    ...actions,
  }
  return {
    workspace,
    rightSidebar: {
      diffOpen: false,
      extensionSidePanel: null,
      resourcesTarget: null,
      sessionTreeOpen: false,
      hiveOpen: false,
      workspaceFile: null,
      ...rightSidebar,
    },
    rightSidebarActions,
  } satisfies ChatRouteProps
}

type RouteSidebar = Partial<ChatRouteProps['rightSidebar']>

/**
 * Renders the chat route for one Session; `switchTo` moves it to another, as a sidebar click
 * does. `commits` holds each commit's Session and whether its Summary showed.
 */
export function renderSessionSwitch(sessionId: string, rightSidebar: RouteSidebar) {
  const commits: { readonly sessionId: string; readonly summaryShown: boolean }[] = []
  function recordCommit() {
    const main = document.querySelector('main')
    const route = main?.closest('[data-chat-route-session-id]')
    commits.push({
      sessionId: route?.getAttribute('data-chat-route-session-id') ?? '',
      summaryShown: main?.getAttribute('data-summary-suppressed') === 'false',
    })
  }
  const surface = (id: string, sidebar: RouteSidebar) => (
    <Profiler id="chat-route" onRender={recordCommit}>
      <ChatRouteSurface
        {...routeProps({ branchId: null, nodeId: null, sessionId: id }, sidebar, {})}
      />
    </Profiler>
  )
  const view = render(surface(sessionId, rightSidebar))
  const switchTo = (id: string, sidebar: RouteSidebar) => view.rerender(surface(id, sidebar))
  return { commits, switchTo }
}

export function renderChatRoute({
  workspace = { branchId: null, nodeId: null, sessionId: 'session-1' },
  rightSidebar,
  actions = {},
}: {
  readonly workspace?: ChatRouteProps['workspace']
  readonly rightSidebar: Partial<ChatRouteProps['rightSidebar']>
  readonly actions?: Partial<ChatRouteProps['rightSidebarActions']>
}) {
  const props = routeProps(workspace, rightSidebar, actions)
  render(<ChatRouteSurface {...props} />)
  return props.rightSidebarActions
}
