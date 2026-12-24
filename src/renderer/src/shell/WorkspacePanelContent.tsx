import { lazy, Suspense } from 'react'
import type { SessionDetail } from '@shared/types/session'
import { loadSessionSummaryComponents } from '@/features/session-summary'
import type { TerminalOwnerContext } from '@/features/terminal'
import { showChangeRequestInspector } from '@/shared/lib/right-panel-surfaces'
import { PanelErrorBoundary } from '@/shared/ui/PanelErrorBoundary'
import { useUIStore } from './ui-store'
import {
  type BrowserPreviewTabState,
  useWorkspacePanelStore,
  type WorkspacePanelSurface,
} from './workspace-panel-store'

// Every surface below renders only once the Right panel shows it, so none is in the eager shell
// graph (renderer-load B8; renderer.initial.bytes in performance/perf-budgets.json).
const LazyAllPanelsSurface = lazy(() =>
  import('./right-panel/AllPanelsSurface').then((module) => ({
    default: module.AllPanelsSurface,
  })),
)
const LazyWorkspaceProjectActionsSurface = lazy(() =>
  import('./right-panel/WorkspaceProjectActionsSurface').then((module) => ({
    default: module.WorkspaceProjectActionsSurface,
  })),
)
const LazyWorkspaceScheduledTasksSurface = lazy(() =>
  import('./right-panel/WorkspaceScheduledTasksSurface').then((module) => ({
    default: module.WorkspaceScheduledTasksSurface,
  })),
)
const LazyLinkedItemsPanel = lazy(() =>
  // The Session Summary's own lazy entry, so Linked items adds no entry that splits shared chunks.
  loadSessionSummaryComponents().then((module) => ({
    default: module.LinkedItemsPanel,
  })),
)
const LazyActionRunPanel = lazy(() =>
  import('@/features/project-actions/components').then((module) => ({
    default: module.ActionRunPanel,
  })),
)
const LazyTerminalPanel = lazy(() =>
  import('@/features/terminal/components').then((module) => ({
    default: module.TerminalPanel,
  })),
)
const LazyBrowserPreviewPanel = lazy(() =>
  import('@/features/browser-preview/components').then((module) => ({
    default: module.BrowserPreviewPanel,
  })),
)

interface WorkspacePanelContentProps {
  readonly activeBrowser: BrowserPreviewTabState | null
  readonly activeSurface: WorkspacePanelSurface
  readonly onCloseBrowser: (previewId: string) => void
  readonly onReturnToDrawer: () => void
  readonly owner: TerminalOwnerContext
  /** The open Session, whose links Linked items lists; null for a new chat. */
  readonly session: Pick<SessionDetail, 'id' | 'projectPath'> | null
  readonly sidePanelKey: string
}

/**
 * A surface that fills what the panel header leaves, as a flex column, so its own `flex-1`
 * scroll region gets a bounded height and scrolls instead of being cut off at the panel's edge.
 */
const FILLED_SURFACE_CLASS = 'flex min-h-0 flex-1 flex-col'

export function WorkspacePanelContent(props: WorkspacePanelContentProps) {
  const updateBrowser = useWorkspacePanelStore((state) => state.updateBrowser)
  const showToast = useUIStore((state) => state.showToast)
  if (props.activeSurface?.kind === 'all-panels') {
    return (
      <PanelErrorBoundary name="All panels" className={FILLED_SURFACE_CLASS}>
        <Suspense fallback={null}>
          <LazyAllPanelsSurface />
        </Suspense>
      </PanelErrorBoundary>
    )
  }
  if (props.activeSurface?.kind === 'project-actions') {
    return (
      <PanelErrorBoundary name="Project Actions" className={FILLED_SURFACE_CLASS}>
        <Suspense fallback={null}>
          <LazyWorkspaceProjectActionsSurface owner={props.owner} />
        </Suspense>
      </PanelErrorBoundary>
    )
  }
  if (props.activeSurface?.kind === 'scheduled-tasks') {
    return (
      <PanelErrorBoundary name="Scheduled tasks" className={FILLED_SURFACE_CLASS}>
        <Suspense fallback={null}>
          <LazyWorkspaceScheduledTasksSurface />
        </Suspense>
      </PanelErrorBoundary>
    )
  }
  if (props.activeSurface?.kind === 'linked-items') {
    return (
      <PanelErrorBoundary name="Linked items" className={FILLED_SURFACE_CLASS}>
        <Suspense fallback={null}>
          <LazyLinkedItemsPanel
            session={props.session}
            openInInspector={showChangeRequestInspector}
          />
        </Suspense>
      </PanelErrorBoundary>
    )
  }
  if (props.activeSurface?.kind === 'action') {
    return (
      <PanelErrorBoundary name="Action run" className={FILLED_SURFACE_CLASS}>
        <Suspense fallback={null}>
          <LazyActionRunPanel
            key={`${props.owner.ownerKey}:${props.activeSurface.runId}`}
            scope={{
              projectPath: props.activeSurface.projectPath,
              sessionId: props.owner.ownerKey,
            }}
            runId={props.activeSurface.runId}
          />
        </Suspense>
      </PanelErrorBoundary>
    )
  }
  if (props.activeSurface?.kind === 'terminal') {
    return (
      <div className="min-h-0 flex-1">
        <PanelErrorBoundary name="Terminal side panel" className="size-full">
          <Suspense fallback={null}>
            <LazyTerminalPanel
              ownerKey={props.sidePanelKey}
              runtimeOwnerKey={props.owner.ownerKey}
              defaultCwd={props.owner.defaultCwd}
              defaultProvenance={props.owner.defaultProvenance}
              closePanelLabel="Return terminals to bottom"
              onClose={props.onReturnToDrawer}
            />
          </Suspense>
        </PanelErrorBoundary>
      </div>
    )
  }
  const activeBrowser = props.activeBrowser
  return (
    <div className="min-h-0 flex-1">
      {activeBrowser !== null ? (
        <PanelErrorBoundary name="Browser preview" className="size-full">
          <Suspense fallback={null}>
            <LazyBrowserPreviewPanel
              key={activeBrowser.id}
              tab={activeBrowser}
              onClose={() => props.onCloseBrowser(activeBrowser.id)}
              onError={(message) => showToast(message, 'error')}
              onFloat={() => useWorkspacePanelStore.getState().hidePanel(props.owner.ownerKey)}
              onMaterialize={(url, profileId) => {
                try {
                  useWorkspacePanelStore
                    .getState()
                    .materializeBrowser(props.owner.ownerKey, activeBrowser.id, url, profileId)
                } catch (error) {
                  showToast(
                    error instanceof Error ? error.message : 'Browser tab could not open.',
                    'error',
                  )
                }
              }}
              onUpdate={(patch) => updateBrowser(props.owner.ownerKey, activeBrowser.id, patch)}
            />
          </Suspense>
        </PanelErrorBoundary>
      ) : null}
    </div>
  )
}
