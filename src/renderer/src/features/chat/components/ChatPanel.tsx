import type { SessionId } from '@shared/types/brand'
import type { SessionSummary } from '@shared/types/session'
import { lazy, Suspense, useCallback } from 'react'
import { useChangeRequestLinkScope } from '@/features/change-request-links'
import { ChatFileDropArea } from '@/features/composer/components'
import { AskOtherModelsHost } from '@/features/parallel-waggle'
import {
  SessionMessageResourcesProvider,
  type SessionResourceBrowserTarget,
  useSessionResourceBackfill,
  loadSessionSummaryComponents,
  useSessionResourceOwnerActivation,
} from '@/features/session-summary'
import type { SessionSummaryExtensionSidePanelTarget } from '@/features/session-summary/components'
import { useSessionStore } from '@/features/sessions/state'
import {
  ChatSurfaceSizeContext,
  chatSurfaceMarks,
  useObservedChatSurfaceSize,
} from '@/shared/hooks/useChatSurfaceSize'
import { PanelErrorBoundary } from '@/shared/ui/PanelErrorBoundary'
import { useSessionFloatingPreviewStatus } from '@/shell'
import { useChatPanelSections } from '../hooks/use-chat-panel-controller'
import { useSessionSummarySpace } from '../hooks/use-session-summary-space'
import { SESSION_SUMMARY_DOCKED_CHAT_CLASS } from '../lib/chat-content-layout'
import type { ChatPanelSections } from '../model'
import { useAgentLoopEventStore } from '../state/agent-loop-event-store'
import { AgentNotificationStack } from './AgentNotificationStack'
import { ArchivedSessionNotice } from './ArchivedSessionNotice'
import { ChatComposerStack } from './ChatComposerStack'
import { ChatDisplayPathProvider } from './ChatDisplayPathContext'
import { SessionChatShellCommandProvider } from './ChatShellCommandContext'
import { ChatTranscript } from './ChatTranscript'
import { DeletedPiSessionFileNotice } from './DeletedPiSessionFileNotice'

// The Summary overlay and the resource viewer are overlays over the chat, not part of its first
// paint, so their code loads beside the chat instead of inside its route chunk (renderer-load B8).
const LazySessionSummaryHub = lazy(() =>
  loadSessionSummaryComponents().then((module) => ({
    default: module.SessionSummaryHub,
  })),
)
const LazySessionResourceViewer = lazy(() =>
  loadSessionSummaryComponents().then((module) => ({
    default: module.SessionResourceViewer,
  })),
)

interface ChatPanelContentProps {
  readonly sections: ChatPanelSections
  readonly onOpenSessionTree?: () => void
  readonly onOpenDiff?: () => void
  readonly onOpenChangeRequest?: (url: string) => void
  readonly onOpenResources?: (target: SessionResourceBrowserTarget) => void
  readonly onOpenExtensionSidePanel?: (target: SessionSummaryExtensionSidePanelTarget) => void
  readonly onOpenWorkspaceFile?: ((relativePath: string, line?: number | null) => void) | null
  readonly rightSidebarOpen?: boolean
}

function SessionNotificationStack({
  sessionId,
  events,
}: {
  readonly sessionId: SessionId | null
  readonly events: ChatPanelSections['agentInteractionEvents']
}) {
  const dismissNotification = useAgentLoopEventStore((state) => state.dismissNotification)
  const handleDismiss = useCallback(
    (interactionId: string) => {
      if (sessionId) dismissNotification(sessionId, interactionId)
    },
    [dismissNotification, sessionId],
  )
  return <AgentNotificationStack events={events} onDismiss={handleDismiss} />
}

const NODE_ID_SEPARATOR = '\u0000'

function messageNodeIds(section: ChatPanelSections['transcript']) {
  return section.messages.map((message) => message.metadata?.sessionNodeId ?? message.id)
}

/**
 * Node ids as one string. The message list is a new array whenever any message changes (a tool
 * result, a settled answer), while its ids rarely do; deriving the id lists from this key keeps
 * their identity, so the Session Summary and the resource viewer render only when ids change.
 */
function nodeIdsKey(ids: readonly string[]) {
  return ids.join(NODE_ID_SEPARATOR)
}

/**
 * The id list and set for a key, memoized on the key alone. Inline, they joined the memo scope of
 * the message list and were rebuilt with it.
 */
function useNodeIdsForKey(key: string) {
  // It calls no hook, so the compiler skips it unless asked.
  'use memo'
  const ids: readonly string[] = key === '' ? [] : key.split(NODE_ID_SEPARATOR)
  return ids
}

function summaryNeedsTransientOverlay(hasSpace: boolean, floatingPreviewVisible: boolean) {
  return !hasSpace || floatingPreviewVisible
}

function matchesHiveSession(candidate: SessionSummary | null | undefined, sessionId: string) {
  return (
    candidate?.id === sessionId &&
    (candidate.lineage?.role === 'queen' || candidate.lineage?.role === 'worker')
  )
}

/** Whether the active Session belongs to a Hive the session store knows. */
function useHiveAvailable(activeSessionId: string | null) {
  return useSessionStore((state) => {
    if (!activeSessionId) return false
    return [
      state.activeSessionTree?.session,
      ...state.hiveSessions,
      ...state.sessions,
      ...state.archivedSessions,
    ].some((candidate) => matchesHiveSession(candidate, activeSessionId))
  })
}

/**
 * The transcript and the notices that float over it. Never less than three lines of the
 * transcript (4.5rem): the docked cards above the composer, which scroll, give way first
 * (`docs/specs/session-pop-out.md`, "The chat surface at small sizes"). In a roomy chat the dock
 * scrolled nowhere, and an opened question over an opened queue left the transcript 49px at
 * 560 × 700 and 110% with touch. The one exception is a card the user opened in a short chat: its
 * heading and decisions come before those three lines, so it is whole where the dock alone cannot
 * hold it (the smallest pop-out at 125% with touch), unless the keyboard is in the transcript
 * (`globals.css`) or a notice shows there, which needs those lines (it had 0 to 23px). The notices
 * end with the transcript, so they never cover the composer.
 */
function ChatTranscriptArea({
  sections,
  openInInspector,
}: {
  readonly sections: ChatPanelSections
  readonly openInInspector: (url: string) => void
}) {
  // Its listeners go on this element, so request links preview without a wrapper between the
  // chat surface and this area (the `min-h-18` floor must stay the surface's direct child).
  const links = useChangeRequestLinkScope({
    sessionId: sections.transcript.activeSessionId,
    projectPath: sections.transcript.projectPath,
    openInInspector,
  })
  return (
    <div
      data-chat-transcript-area=""
      className="relative flex min-h-18 flex-1 flex-col overflow-hidden"
      {...links.listeners}
    >
      {/* Anchored here rather than inside the composer: the composer area is reserved for
        requests that hold the run, so the surface a user must answer is always the one
        nearest the prompt input, and a notice that can never be answered floats clear of
        it. */}
      <PanelErrorBoundary name="Notifications">
        <SessionNotificationStack
          events={sections.agentInteractionEvents}
          key={sections.transcript.activeSessionId ?? 'no-session'}
          sessionId={sections.transcript.activeSessionId}
        />
      </PanelErrorBoundary>
      <PanelErrorBoundary name="Chat transcript" className="flex flex-1 flex-col overflow-hidden">
        <ChatTranscript
          section={sections.transcript}
          renderVisibleMessageRows={(nodeIds, rows) => (
            <SessionMessageResourcesProvider
              sessionId={sections.transcript.activeSessionId}
              nodeIds={nodeIds}
            >
              {rows}
            </SessionMessageResourcesProvider>
          )}
        />
      </PanelErrorBoundary>
      {links.preview}
    </div>
  )
}

function activeSessionIdOf(sections: ChatPanelSections) {
  return sections.transcript.activeSessionId ? String(sections.transcript.activeSessionId) : null
}

function summaryMessageCountOf(sections: ChatPanelSections) {
  if (sections.composer.isFirstMessage) return 0
  return Math.max(sections.transcript.messages.length, sections.transcript.chatRows.length)
}

export function ChatPanelContent({
  sections,
  onOpenDiff = () => {},
  onOpenChangeRequest = () => {},
  onOpenResources = () => {},
  onOpenExtensionSidePanel = () => {},
  onOpenWorkspaceFile = null,
  rightSidebarOpen = false,
  ...sessionTree
}: ChatPanelContentProps) {
  const activeSessionId = activeSessionIdOf(sections)
  const hiveAvailable = useHiveAvailable(activeSessionId)
  useSessionResourceOwnerActivation(sections.transcript.activeSessionId)
  const summaryMessageCount = summaryMessageCountOf(sections)
  const resourceSessionId = summaryMessageCount > 0 ? activeSessionId : null
  useSessionResourceBackfill(resourceSessionId)
  const activeMessageNodeIds = useNodeIdsForKey(nodeIdsKey(messageNodeIds(sections.transcript)))
  const activePathNodeIds = sections.transcript.activePathNodeIds ?? activeMessageNodeIds
  const { panelRef, hasSpace } = useSessionSummarySpace(rightSidebarOpen)
  const surfaceSize = useObservedChatSurfaceSize(panelRef)
  const floatingPreviewVisible = useSessionFloatingPreviewStatus(activeSessionId)
  return (
    <ChatSurfaceSizeContext value={surfaceSize}>
      <div className="flex size-full overflow-hidden">
        <ChatFileDropArea
          ref={panelRef}
          className={`relative flex min-w-0 flex-1 flex-col overflow-hidden bg-bg ${SESSION_SUMMARY_DOCKED_CHAT_CLASS}`}
          data-chat-panel-main="true"
          {...chatSurfaceMarks(surfaceSize)}
          data-session-summary-space={hasSpace ? 'available' : 'constrained'}
        >
          <ChatDisplayPathProvider
            projectPath={sections.transcript.projectPath}
            worktreePath={sections.transcript.worktreePath}
            workingPath={sections.transcript.workingPath}
            onOpenWorkspaceFile={onOpenWorkspaceFile}
          >
            <SessionChatShellCommandProvider
              session={sections.composer.session}
              projectPath={sections.transcript.projectPath}
            >
              {/* A lazy surface's chunk can fail to load (an update swapped the hashed renderer
            chunks): its own boundary keeps the transcript and composer mounted. */}
              <PanelErrorBoundary name="Session Summary">
                <Suspense fallback={null}>
                  <LazySessionSummaryHub
                    key={activeSessionId ?? 'no-session-summary'}
                    input={{
                      session: sections.composer.session,
                      activeBranchId: sections.transcript.activeBranchId ?? null,
                      activePathNodeIds,
                      messageCount: summaryMessageCount,
                      hiveAvailable,
                      autoHidden: summaryNeedsTransientOverlay(hasSpace, floatingPreviewVisible),
                      rightSidebarOpen,
                      extensionRegistry: sections.extensionRegistry,
                      extensionProjectPaths: sections.extensionProjectPaths,
                      onOpenDiff,
                      onOpenChangeRequest,
                      onOpenResources,
                      onOpenExtensionSidePanel,
                    }}
                  />
                </Suspense>
              </PanelErrorBoundary>
              <PanelErrorBoundary name="Resource viewer">
                <Suspense fallback={null}>
                  <LazySessionResourceViewer
                    activeSessionId={activeSessionId}
                    activeBranchId={sections.transcript.activeBranchId ?? null}
                    activePathNodeIds={activePathNodeIds}
                  />
                </Suspense>
              </PanelErrorBoundary>

              <ChatTranscriptArea sections={sections} openInInspector={onOpenChangeRequest} />
              {sections.askOtherModels ? <AskOtherModelsHost {...sections.askOtherModels} /> : null}

              <ArchivedSessionNotice />
              <DeletedPiSessionFileNotice />
              <PanelErrorBoundary name="Composer">
                <ChatComposerStack
                  agentInteractions={sections.agentInteractions}
                  extensionProjectPaths={sections.extensionProjectPaths}
                  extensionRegistry={sections.extensionRegistry}
                  onRespondAgentInteraction={sections.onRespondAgentInteraction}
                  section={sections.composer}
                  {...sessionTree}
                />
              </PanelErrorBoundary>
            </SessionChatShellCommandProvider>
          </ChatDisplayPathProvider>
        </ChatFileDropArea>
      </div>
    </ChatSurfaceSizeContext>
  )
}

export function ChatPanel() {
  const sections = useChatPanelSections()
  return <ChatPanelContent sections={sections} />
}
