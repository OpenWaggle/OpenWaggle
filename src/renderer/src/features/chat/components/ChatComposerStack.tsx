import type { AgentSendPayload } from '@shared/types/agent'
import type {
  AgentLoopInteraction,
  AgentLoopInteractionResponse,
} from '@shared/types/agent-loop-interaction'
import type { SessionId } from '@shared/types/brand'
import type { ExtensionContributionRegistryView } from '@shared/types/extensions'
import { useNavigate } from '@tanstack/react-router'
import { useSessionFollowUpQueue } from '@/features/chat/hooks/useSessionFollowUpQueue'
import { useBranchSummaryStore } from '@/features/chat/state/branch-summary-store'
import { useIsFinishingRunStoppable } from '@/features/chat/state/run-finishing-store'
import { Composer } from '@/features/composer/components'
import { useScopedComposerDrafts } from '@/features/composer/hooks'
import { WaggleCollaborationStatus as WaggleCollaborationStatusBanner } from '@/features/waggle/components'
import { composerSendFailureDisposition } from '../hooks/composer-send-failure'
import { useComposerSendGate } from '../hooks/useComposerSendGate'
import { usePiSessionContinuationGate } from '../hooks/usePiSessionContinuationGate'
import { CHAT_CONTENT_FRAME_CLASS } from '../lib/chat-content-layout'
import { getTimelineCompactionStatus, isCompactionRunning } from '../lib/compaction-lifecycle'
import type { ChatComposerSectionState } from '../model'
import { withInlineVisualizationContext } from '../state/inline-visualization-state'
import { ChatComposerCommandPalette } from './ChatComposerCommandPalette'
import { ChatComposerDock } from './ChatComposerDock'
import { ComposerSessionSetupDock } from './ComposerSessionSetupDock'
import { PiSessionContinuationPrompt } from './PiSessionContinuationPrompt'
import { SessionAuthorizationModeMenu } from './SessionAuthorizationModeMenu'
import { SessionForkSelector } from './SessionForkSelector'

interface ChatComposerStackProps {
  readonly section: ChatComposerSectionState
  readonly agentInteractions?: readonly AgentLoopInteraction[]
  readonly extensionRegistry?: ExtensionContributionRegistryView | null
  readonly extensionProjectPaths?: readonly string[]
  readonly onRespondAgentInteraction: (
    interaction: AgentLoopInteraction,
    response: AgentLoopInteractionResponse,
  ) => Promise<void>
  readonly onOpenSessionTree?: () => void
}

const EMPTY_AGENT_INTERACTIONS: readonly AgentLoopInteraction[] = []
const EMPTY_EXTENSION_PROJECT_PATHS: readonly string[] = []

function noOp() {}

/** A finishing Run offers Stop while its agent still works on, such as an extension's check. */
function useComposerRunFinishing(
  status: ChatComposerSectionState['status'],
  sessionId: SessionId | null,
) {
  const stoppable = useIsFinishingRunStoppable(sessionId)
  if (status !== 'finishing') return undefined
  return stoppable ? ('stoppable' as const) : ('settling' as const)
}

function canSteerQueuedMessages(section: ChatComposerSectionState) {
  const timelineCompactionStatus = getTimelineCompactionStatus(section.compactionStatus)
  const isStandaloneManualCompaction =
    timelineCompactionStatus?.reason === 'manual' && isCompactionRunning(section.compactionStatus)
  // A finishing Run has nothing left to steer into.
  return (
    section.status !== 'ready' &&
    section.status !== 'error' &&
    section.status !== 'finishing' &&
    !isStandaloneManualCompaction
  )
}

function branchSummaryComposerMode(
  branchSummaryMode: 'choice' | 'summarizing' | 'custom' | null,
  sessionDetailPending: boolean,
) {
  const placeholder = sessionDetailPending
    ? 'Loading session draft…'
    : branchSummaryMode === 'custom'
      ? 'Custom instructions for the branch summary'
      : undefined
  return {
    disabled:
      sessionDetailPending || branchSummaryMode === 'choice' || branchSummaryMode === 'summarizing',
    ...(placeholder === undefined ? {} : { placeholder }),
    requiresText: branchSummaryMode === 'custom',
    clearOnSubmit: branchSummaryMode !== 'custom',
    recordHistory: branchSummaryMode !== 'custom',
    allowEnqueue: branchSummaryMode !== 'custom',
    ...(branchSummaryMode === 'custom' ? { sendTitle: 'Summarize branch' } : {}),
  }
}

function ComposerOverlays({
  section,
  onOpenSessionTree,
}: {
  readonly section: ChatComposerSectionState
  readonly onOpenSessionTree?: () => void
}) {
  const {
    activeSessionId,
    waggleStatus,
    slashCommandMenuOpen,
    slashSkills,
    forkSelectorOpen,
    forkTargets,
    onStopCollaboration,
    onSelectSkill,
    onStartWaggle,
    onOpenForkSelector,
    onCloseForkSelector,
    onSelectForkTarget,
    onCloneToNewSession,
  } = section

  return (
    <>
      <WaggleCollaborationStatusBanner
        currentSessionId={activeSessionId}
        onStop={waggleStatus !== 'idle' ? onStopCollaboration : noOp}
      />
      <ChatComposerCommandPalette
        open={slashCommandMenuOpen}
        slashSkills={slashSkills}
        onSelectSkill={onSelectSkill}
        onStartWaggle={onStartWaggle}
        {...(onOpenSessionTree === undefined ? {} : { onOpenSessionTree })}
        onForkToNewSession={onOpenForkSelector}
        onCloneToNewSession={onCloneToNewSession}
      />
      <SessionForkSelector
        open={forkSelectorOpen}
        targets={forkTargets}
        onSelect={onSelectForkTarget}
        onClose={onCloseForkSelector}
      />
      <PiSessionContinuationPrompt />
    </>
  )
}

/**
 * The composer stack.
 *
 * The control row below the input uses `min-h-7` with `flex-wrap` rather than a fixed
 * height. The compact controls are shorter than 28px so the envelope is unchanged, but the
 * vanished-worktree notice needs room for its message and actions: inside a fixed-height
 * row flex shrank it to zero width and left its buttons underneath the run-target picker,
 * unclickable in the app while component tests passed.
 */
/**
 * Queueing runs the same gate as sending.
 *
 * A queued message is dispatched later with the raw send, so queueing was a way straight past the
 * gate: main rejected it with a bare thrown error - its own comment says reaching there means
 * something bypassed the gate - and the message was silently re-enqueued instead of the user
 * seeing the recover-or-switch notice.
 */
export async function enqueueIfAllowed(input: {
  readonly payload: AgentSendPayload
  readonly activeSessionId: SessionId | null
  readonly sendBlockedReason: string | null
  readonly enqueue: (payload: AgentSendPayload) => Promise<void>
  readonly onToast: (message: string) => void
}) {
  if (input.sendBlockedReason !== null) {
    input.onToast(input.sendBlockedReason)
    return false
  }
  if (!input.activeSessionId) return false
  try {
    await input.enqueue(withInlineVisualizationContext(input.activeSessionId, input.payload))
    return true
  } catch (error) {
    input.onToast(error instanceof Error ? error.message : String(error))
    throw error
  }
}

export function ChatComposerStack({
  section,
  agentInteractions = EMPTY_AGENT_INTERACTIONS,
  extensionRegistry = null,
  extensionProjectPaths = EMPTY_EXTENSION_PROJECT_PATHS,
  onRespondAgentInteraction,
  ...sessionTree
}: ChatComposerStackProps) {
  const { activeSessionId, isLoading, onSendWithWaggle, onToast } = section
  const draftContextReady = useScopedComposerDrafts(activeSessionId)
  const { strip, guardedSend, guardedSendInBackground, sendBlockedReason } = useComposerSendGate({
    activeSessionId,
    session: section.session,
    isFirstMessage: section.isFirstMessage,
    onSend: onSendWithWaggle,
    onToast,
  })
  const continuationSend = usePiSessionContinuationGate({
    activeSessionId,
    session: section.session,
    send: guardedSend,
  })
  const followUpQueue = useSessionFollowUpQueue(activeSessionId)
  const finishing = useComposerRunFinishing(section.status, activeSessionId)
  const branchSummaryMode = useBranchSummaryStore((s) => s.prompt?.mode ?? null)
  const navigate = useNavigate()
  // The composer's hooks render without a Router, so the group opens from here.
  const openParallelWaggleGroup = (groupId: string) => {
    void navigate({ to: '/parallel-waggle/$groupId', params: { groupId } })
  }
  return (
    <>
      <ComposerOverlays section={section} {...sessionTree} />

      {/* The docked cards scroll between the transcript's 4.5rem and a composer that is always
          whole (`docs/specs/session-pop-out.md`, "The chat surface at small sizes"). In a roomy
          chat too: an opened question over an opened queue left the transcript 49px at 560 x 700
          and 110% with touch. */}
      <div
        className={`${CHAT_CONTENT_FRAME_CLASS} flex min-h-0 flex-col pb-5 chat-short:pb-1`}
        data-chat-composer-form="true"
      >
        <ChatComposerDock
          agentInteractions={agentInteractions}
          canSteer={canSteerQueuedMessages(section)}
          extensionProjectPaths={extensionProjectPaths}
          extensionRegistry={extensionRegistry}
          onRespondAgentInteraction={onRespondAgentInteraction}
          section={section}
        />
        <div className="shrink-0">
          <ComposerSessionSetupDock section={section} strip={strip} />
          <Composer
            accessControl={
              <SessionAuthorizationModeMenu
                disabled={section.sessionDetailPending}
                projectPath={section.projectPath ?? null}
                session={section.session}
                onSetAuthorizationMode={section.onSetAuthorizationMode}
              />
            }
            onSend={continuationSend}
            onEnqueue={(payload) =>
              enqueueIfAllowed({
                payload,
                activeSessionId,
                sendBlockedReason,
                enqueue: followUpQueue.enqueue,
                onToast,
              })
            }
            onCancel={section.onCancel}
            isLoading={isLoading}
            {...(finishing === undefined ? {} : { finishing })}
            mode={{
              ...branchSummaryComposerMode(
                branchSummaryMode,
                section.sessionDetailPending || !draftContextReady,
              ),
              queuedMessagesSessionId: activeSessionId,
              openParallelWaggleGroup,
              ...(guardedSendInBackground ? { onSendInBackground: guardedSendInBackground } : {}),
              onSendFailure: (cause) => composerSendFailureDisposition(cause, activeSessionId),
            }}
            onToast={onToast}
          />
        </div>
      </div>
    </>
  )
}
