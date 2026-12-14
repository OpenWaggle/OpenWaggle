import type {
  AgentLoopInteraction,
  AgentLoopInteractionResponse,
} from '@shared/types/agent-loop-interaction'
import type { ExtensionContributionRegistryView } from '@shared/types/extensions'
import { useRef, useState } from 'react'
import { BranchSummaryPrompt, QueuedMessages } from '@/features/composer/components'
import { ExtensionAgentLoopStatusWidgets } from '@/features/extensions'
import { createDockedCards, DockedCardsContext } from '@/shared/hooks/docked-cards'
import { useFoldDoubleClickGuard } from '@/shared/hooks/useFoldDoubleClickGuard'
import { useNoticeRoom } from '@/shared/hooks/useNoticeRoom'
import { projectName } from '@/shared/lib/format'
import type { ChatComposerSectionState } from '../model'
import { useSessionPendingReports } from '../hooks/useSessionPendingReports'
import { AgentCustomInteractionComposerFallback } from './AgentCustomInteractionComposerFallback'
import { AgentInteractionComposerPrompt } from './AgentInteractionComposerPrompt'
import { ChatComposerExtensionDialogs } from './ChatComposerExtensionDialogs'
import { StuckWorkerCard } from './StuckWorkerCard'

function runStatusTone(status: ChatComposerSectionState['status']) {
  if (status === 'streaming' || status === 'submitted') return 'running' as const
  if (status === 'compacting' || status === 'retrying') return 'running' as const
  return 'neutral' as const
}

/** Last path segment, so a project-scoped approval names somewhere the user recognises. */
function projectDisplayName(projectPath: string | null) {
  if (!projectPath) return null
  return projectName(projectPath)
}

/**
 * The cards docked above the composer: the branch summary prompt, the request that holds the Run,
 * a stuck Worker's card, extension interactions and status widgets, then the reports the Session
 * has not read and the queued messages, last, on the composer. The queue's shell is made to sit
 * on the composer, open at its bottom, so nothing comes between them:
 * whatever asks the user something goes above the queue, in the page as on screen, so Tab and the
 * dock's scroll keys meet it first.
 *
 * At the main window's usual sizes this is a plain block, so the cards lay out as they always
 * have. In a small chat it is the one part between the transcript and the composer that gives up
 * height: it scrolls, so the transcript keeps its three lines and the composer stays whole
 * (`docs/specs/session-pop-out.md`, "The chat surface at small sizes").
 */
export function ChatComposerDock({
  section,
  canSteer,
  agentInteractions,
  extensionRegistry,
  extensionProjectPaths,
  onRespondAgentInteraction,
}: {
  readonly section: ChatComposerSectionState
  readonly canSteer: boolean
  readonly agentInteractions: readonly AgentLoopInteraction[]
  readonly extensionRegistry: ExtensionContributionRegistryView | null
  readonly extensionProjectPaths: readonly string[]
  readonly onRespondAgentInteraction: (
    interaction: AgentLoopInteraction,
    response: AgentLoopInteractionResponse,
  ) => Promise<void>
}) {
  const dockRef = useRef<HTMLDivElement>(null)
  useFoldDoubleClickGuard(dockRef)
  const noticeRoom = useNoticeRoom(dockRef)
  // In a short chat one of its cards is open at a time.
  const [cards] = useState(createDockedCards)
  const pendingReports = useSessionPendingReports(section.activeSessionId)
  return (
    <DockedCardsContext value={cards}>
      {/*
       * It scrolls where the transcript would fall under its 4.5rem, reversed so its scroll starts
       * at the end, the queue's line on the composer, and a card grows upward as it opens: its Hide
       * comes where its line's toggle was, in a roomy chat too, where none of its rows pin. The
       * inner block keeps the cards in reading order.
       */}
      <div
        className="flex min-h-0 flex-col-reverse overflow-y-auto overscroll-contain"
        data-chat-dock=""
        // How much of the transcript a shown notice keeps while a card is open (`globals.css`).
        data-dock-notice={noticeRoom === 'full' ? undefined : noticeRoom}
        ref={dockRef}
      >
        {/* As wide as the dock: a reversed column otherwise sized it to its widest line. */}
        <div className="w-full">
          <BranchSummaryPrompt
            onNoSummary={section.onSkipBranchSummary}
            onSummarize={section.onSummarizeBranch}
            onCustomSummary={section.onStartCustomBranchSummary}
            onCancel={section.onCancelBranchSummary}
          />
          <AgentInteractionComposerPrompt
            interactions={agentInteractions}
            onRespond={onRespondAgentInteraction}
            projectName={projectDisplayName(section.session?.projectPath ?? null)}
          />
          <StuckWorkerCard onRetry={section.onRetryLastRun} sessionId={section.activeSessionId} />
          <AgentCustomInteractionComposerFallback
            extensionProjectPaths={extensionProjectPaths}
            extensionRegistry={extensionRegistry}
            interactions={agentInteractions}
            onRespond={onRespondAgentInteraction}
          />
          <ChatComposerExtensionDialogs
            agentInteractions={agentInteractions}
            extensionProjectPaths={extensionProjectPaths}
            extensionRegistry={extensionRegistry}
            onRespond={onRespondAgentInteraction}
          />
          <div className="contents" data-extension-run-status-host="true">
            <ExtensionAgentLoopStatusWidgets
              input={{
                surface: 'status',
                status: {
                  label: 'Run status',
                  tone: runStatusTone(section.status),
                },
              }}
              projectPaths={extensionProjectPaths}
              registry={extensionRegistry}
            />
          </div>
          <QueuedMessages
            sessionId={section.activeSessionId}
            onSteer={section.onSteer}
            isStreaming={canSteer}
            onToast={section.onToast}
            pendingReports={pendingReports}
          />
        </div>
      </div>
    </DockedCardsContext>
  )
}
