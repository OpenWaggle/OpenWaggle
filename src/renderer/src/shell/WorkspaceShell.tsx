import { useRouterState } from '@tanstack/react-router'
import { lazy, type ReactNode, Suspense, useEffect } from 'react'
import {
  useBackgroundRunMonitor,
  useSetupActionTerminalReconciliation,
} from '@/features/chat/hooks'
import { ActiveParallelWaggleStrip, useParallelWaggleGroupSync } from '@/features/parallel-waggle'
import { ActionPanelLayout } from '@/features/project-actions'
import { useProjectCloneSync } from '@/features/repository-clone/hooks'
import { useProjectCloneStore } from '@/features/repository-clone/state'
import { useScheduledTasksMonitor } from '@/features/scheduled-tasks'
import { useReaderPlaceStore } from '@/features/sessions/state'
import { usePreferencesStore } from '@/features/settings/state'
import { Sidebar } from '@/features/sidebar/components'
import { useTerminalActivityMonitor } from '@/features/terminal'
import { Header } from '@/shell/Header'
import { ToastOverlay } from '@/shell/ToastOverlay'
import { useUIStore } from '@/shell/ui-store'
import { useShellNotices } from '@/shell/useShellNotices'
import { usePoppedOutSessionBrowserOwner } from './usePoppedOutSessionBrowserOwner'
import { useRestoredBrowserPreviewOwners } from './useRestoredBrowserPreviewOwners'
import { useDesktopNativeAdmissionStore } from './desktop-native-admission-store'
import { RightSidebarClaimProvider } from './RightSidebarClaim'
import { FloatingNoticeRegion, FloatingNotices } from './FloatingNotices'
import { SessionHostUnreachableNotice } from './SessionHostUnreachableNotice'
import { StaleSessionHostNotice } from './StaleSessionHostNotice'
import { RightPanelCommandPalette } from './right-panel/RightPanelCommandPalette'
import { RightPanelHost } from './right-panel/RightPanelHost'
import { RightPanelMaximizePublisher } from './right-panel/RightPanelMaximizePublisher'
import { isRightPanelChatPath } from './right-panel/useRightPanelRouteNavigation'
import { useWorkspaceLifecycle } from './useWorkspaceLifecycle'
import { WorkspaceRightPanel } from './WorkspaceRightPanel'
import { WorkspaceTerminal } from './WorkspaceTerminal'

const LazyFeedbackModal = lazy(() =>
  import('@/features/feedback/components/FeedbackModal').then((module) => ({
    default: module.FeedbackModal,
  })),
)
const LazyNewSessionModal = lazy(() =>
  import('@/features/sidebar/components/NewSessionModal').then((module) => ({
    default: module.NewSessionModal,
  })),
)
const LazyCloneRepositoryDialog = lazy(() =>
  import('@/features/repository-clone/components').then((module) => ({
    default: module.CloneRepositoryDialog,
  })),
)
const LazyProjectContentSearch = lazy(() =>
  import('@/features/workspace-files/components/ProjectContentSearch').then((module) => ({
    default: module.ProjectContentSearch,
  })),
)
const LazyProjectFilePicker = lazy(() =>
  import('@/features/workspace-files/components/ProjectFilePicker').then((module) => ({
    default: module.ProjectFilePicker,
  })),
)
// Loaded once desktop tools need a notice, which a healthy window never shows.
const LazyDesktopNativeAdmissionNotice = lazy(() =>
  import('./lazy-notice-cards').then((module) => ({
    default: module.DesktopNativeAdmissionNotice,
  })),
)
// Loaded only for a profile that had Sessions before Memory shipped, until it answers (#622).
const LazyMemorySetupDialog = lazy(() =>
  import('@/features/onboarding/components/MemorySetupDialog').then((module) => ({
    default: module.MemorySetupDialog,
  })),
)
const LazyWorkspaceBrowserFloatingPreview = lazy(() =>
  import('./WorkspaceBrowserFloatingPreview').then((module) => ({
    default: module.WorkspaceBrowserFloatingPreview,
  })),
)
// Loaded only once the user qualifies for the one-time GitHub star prompt.
const LazyGitHubStarPromptCard = lazy(() =>
  import('@/features/github-star-prompt/components/GitHubStarPromptCard').then((module) => ({
    default: module.GitHubStarPromptCard,
  })),
)

/**
 * Settings, a Sidebar page and a Parallel Waggle Overview, none of which names a Session;
 * `/usage` only redirects to its page now.
 */
const FULL_PAGE_PATH = /^\/(?:settings|pages|parallel-waggle)(?:\/|$)/

function AdmissionNotice() {
  const shown = useDesktopNativeAdmissionStore((state) => state.notice.kind !== 'hidden')
  return (
    <FloatingNoticeRegion>
      {shown ? (
        <Suspense fallback={null}>
          <LazyDesktopNativeAdmissionNotice />
        </Suspense>
      ) : null}
    </FloatingNoticeRegion>
  )
}

interface WorkspaceShellProps {
  readonly children: ReactNode
}

export function WorkspaceShell({ children }: WorkspaceShellProps) {
  useWorkspaceLifecycle()
  useBackgroundRunMonitor()
  useTerminalActivityMonitor()
  useSetupActionTerminalReconciliation()
  useScheduledTasksMonitor()
  useShellNotices()
  useParallelWaggleGroupSync()
  useProjectCloneSync()
  usePoppedOutSessionBrowserOwner()
  useRestoredBrowserPreviewOwners()
  const loadDesktopNativeAdmission = useDesktopNativeAdmissionStore((state) => state.load)
  useEffect(loadDesktopNativeAdmission, [loadDesktopNativeAdmission])
  const feedbackModalOpen = useUIStore((s) => s.feedbackModalOpen)
  const newSessionModalOpen = useUIStore((s) => s.newSessionModalOpen)
  const cloneRepositoryModalOpen = useProjectCloneStore((s) => s.dialogOpen)
  const closeCloneRepositoryModal = useProjectCloneStore((s) => s.closeDialog)
  const githubStarPromptVisible = useUIStore((s) => s.githubStarPromptPhase !== 'hidden')
  const memorySetupPending = usePreferencesStore(
    (state) => state.isLoaded && state.settings.memoryExistingUserSetup === 'pending',
  )
  const commandSurface = useUIStore((s) => s.commandSurface)
  // Settings and the Sidebar pages fill the main area: no chat header, which names a Session, and
  // no right panel (ADR 0093).
  const fullPageOpen = useRouterState({
    select: (state) => FULL_PAGE_PATH.test(state.location.pathname),
  })
  // The status monitor's handlers run outside a render and cannot ask the router.
  const setReaderOnFullPage = useReaderPlaceStore((state) => state.setOnFullPage)
  useEffect(() => {
    setReaderOnFullPage(fullPageOpen)
  }, [fullPageOpen, setReaderOnFullPage])
  const chatRoute = useRouterState({
    select: (state) => isRightPanelChatPath(state.location.pathname),
  })

  return (
    <RightSidebarClaimProvider>
      <div className="flex size-full overflow-hidden bg-bg">
        {/* First in the page, so a keyboard reaches a notice's action without crossing the app. */}
        <FloatingNotices>
          <ToastOverlay />
          <AdmissionNotice />
          <SessionHostUnreachableNotice />
          <StaleSessionHostNotice />
          <Suspense fallback={null}>
            {githubStarPromptVisible && <LazyGitHubStarPromptCard />}
          </Suspense>
        </FloatingNotices>
        <Sidebar />

        <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
          {!fullPageOpen && <Header />}
          {!fullPageOpen && <ActiveParallelWaggleStrip />}
          <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
            <ActionPanelLayout>
              <WorkspaceRightPanel hidden={fullPageOpen}>
                <div className="relative flex size-full min-h-0 min-w-0 flex-col overflow-hidden">
                  {children}
                  <WorkspaceTerminal />
                  <Suspense fallback={null}>
                    <LazyWorkspaceBrowserFloatingPreview />
                  </Suspense>
                </div>
              </WorkspaceRightPanel>
            </ActionPanelLayout>
            {chatRoute ? <RightPanelHost /> : null}
            <RightPanelMaximizePublisher />
          </div>
        </div>

        <Suspense fallback={null}>
          {feedbackModalOpen && <LazyFeedbackModal />}
          {newSessionModalOpen && <LazyNewSessionModal />}
          {cloneRepositoryModalOpen && (
            <LazyCloneRepositoryDialog onClose={closeCloneRepositoryModal} />
          )}
          {memorySetupPending && <LazyMemorySetupDialog />}
          {commandSurface === 'commands' && <RightPanelCommandPalette chatRoute={chatRoute} />}
          {commandSurface === 'files' && <LazyProjectFilePicker />}
          {commandSurface === 'content' && <LazyProjectContentSearch />}
        </Suspense>
      </div>
    </RightSidebarClaimProvider>
  )
}
