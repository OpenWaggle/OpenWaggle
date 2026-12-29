import type { AgentSendPayload } from '@shared/types/agent'
import type { SessionId } from '@shared/types/brand'
import type { SupportedModelId } from '@shared/types/llm'
import type { SessionWorktreePlan } from '@shared/types/session'
import type { ThinkingLevel } from '@shared/types/settings'
import type { WaggleConfig } from '@shared/types/waggle'
import { FirstSendFailed, MessageNotDelivered } from '@/features/chat/lib'
import { createOptimisticUserMessage } from '@/features/chat/lib/useAgentChat.utils'
import { useBackgroundRunStore } from '@/features/chat/state/background-run-store'
import { useChatStore } from '@/features/chat/state/chat-store'
import { useComposerProjectPathFrom } from '@/features/chat/state/composer-project-path'
import { flushDraftAuthorizationModeToSession } from '@/features/chat/state/draft-authorization-mode-store'
import { lockDraftForFirstSend } from '@/features/chat/state/draft-first-send-lock'
import { useFirstSendPendingStore } from '@/features/chat/state/first-send-pending-store'
import { withForegroundSend } from '@/features/chat/state/foreground-send-store'
import { withInlineVisualizationContext } from '@/features/chat/state/inline-visualization-state'
import { useOptimisticUserMessageStore } from '@/features/chat/state/optimistic-user-message-store'
import { usePendingSendStore } from '@/features/chat/state/pending-send-store'
import { settledSessionSettingWrites } from '@/features/chat/state/session-setting-writes'
import {
  DEFAULT_THINKING_LEVEL_TARGET,
  draftThinkingLevel,
  settledThinkingLevelWrites,
} from '@/features/chat/state/session-thinking-level-writes'
import { requestDesktopNotificationPermissionOnce } from '@/features/desktop-notifications'
import { prepareDraftWorktreePlan, snapshotDraftWorktreePlan } from '@/features/git'
import {
  selectDraftWorkspacePreparation,
  validateDraftWorkspacePreparation,
} from '@/features/project-actions'
import { useWaggleStore } from '@/features/waggle/state'
import { api } from '@/shared/lib/ipc'
import { useUIStore } from '@/shell/ui-store'
import { type CreateChat, sendFirstChatMessage } from './useSendMessage.first-chat'
import { endFailedFirstSend, firstSendFailure } from './useSendMessage.first-send-failure'
import { buildSessionWorktreePlan } from './useSendMessage.worktree-plan'

interface SendMessageDeps {
  readonly activeSessionId: SessionId | null
  /** The project a draft's first message starts in; null makes a Chat (`composerProjectPath`). */
  readonly projectPath: string | null
  readonly createSession: (
    projectPath: string,
    worktreePlan?: SessionWorktreePlan,
    thinkingLevel?: ThinkingLevel,
    options?: { readonly activate?: boolean },
  ) => Promise<SessionId>
  /** Creates a new Chat, a draft with no project, its folder named from the first message. */
  readonly createChat?: CreateChat
  /** Pi's default thinking level as last read, which a draft shows without a pick; unknown: undefined. */
  readonly defaultThinkingLevel?: ThinkingLevel
  /**
   * Reads Pi's default as cached now, which a settled draft pick has refreshed. First send reads it
   * after the draft's picks settle; `defaultThinkingLevel` stands in when it reads nothing.
   */
  readonly readDefaultThinkingLevel?: () => ThinkingLevel | undefined
  readonly sendMessage: (payload: AgentSendPayload) => Promise<void>
  readonly sendMessageToSession: (
    sessionId: SessionId,
    payload: AgentSendPayload,
    config: WaggleConfig | null,
  ) => Promise<void>
  readonly sendWaggleMessage: (payload: AgentSendPayload, config: WaggleConfig) => Promise<void>
  readonly startWaggleCollaboration: (sessionId: SessionId, config: WaggleConfig) => void
}

/** Pure factory — testable without React. */
export function createSendHandlers(deps: SendMessageDeps) {
  const {
    activeSessionId,
    projectPath,
    createSession,
    createChat,
    defaultThinkingLevel,
    readDefaultThinkingLevel,
    sendMessage,
    sendMessageToSession,
    sendWaggleMessage,
    startWaggleCollaboration,
  } = deps

  /**
   * Creates the draft's Session and prepares it, then hands it to `deliver` for its first Run.
   * From the moment the Session exists until that Run reports in, it counts as starting a Run, so
   * its settings stay locked and the Host never refuses a pick made in between.
   */
  async function sendFirstMessage(
    draftProjectPath: string,
    promptText: string,
    deliver: (sessionId: SessionId) => Promise<void>,
  ) {
    // Locked before the first await, so no pick lands after this send has started reading them.
    const releaseDraft = lockDraftForFirstSend(draftProjectPath)
    try {
      const worktreePlan = snapshotDraftWorktreePlan(draftProjectPath)
      const preparationProfileId =
        worktreePlan?.plan.workspaceKind === 'worktree' && !worktreePlan.plan.existingWorkspaceId
          ? await validateDraftWorkspacePreparation(
              draftProjectPath,
              worktreePlan.plan.preparationProfileId,
            )
          : null
      // A pick still being written to Pi's default lands first, so defaults change in pick order.
      await settledThinkingLevelWrites(DEFAULT_THINKING_LEVEL_TARGET)
      // Read only now: the draft shows a settled pick as the refreshed default, and a failed pick
      // as the default it left in place. The new Session starts at exactly that level, not at
      // whatever the default is when it is created, and the default is not written again for it.
      const thinkingLevel = draftThinkingLevel(readDefaultThinkingLevel?.() ?? defaultThinkingLevel)
      const background = worktreePlan?.plan.startInBackground === true
      const sessionWorktreePlan = buildSessionWorktreePlan(worktreePlan, promptText)
      const sessionId = background
        ? await createSession(draftProjectPath, sessionWorktreePlan, thinkingLevel, {
            activate: false,
          })
        : await createSession(draftProjectPath, sessionWorktreePlan, thinkingLevel)
      await withForegroundSend(sessionId, async () => {
        try {
          await Promise.all([
            flushDraftAuthorizationModeToSession(draftProjectPath, sessionId),
            ...(preparationProfileId
              ? [selectDraftWorkspacePreparation(draftProjectPath, sessionId, preparationProfileId)]
              : []),
          ])
        } catch (error) {
          throw firstSendFailure(error, sessionId)
        }
        await deliver(sessionId)
      })
      if (background) {
        prepareDraftWorktreePlan(draftProjectPath, draftProjectPath)
        useUIStore.getState().showToast('Started session in background', 'neutral')
      }
    } finally {
      releaseDraft()
    }
  }

  async function handleSend(payload: AgentSendPayload) {
    if (!activeSessionId && !projectPath && createChat) {
      await sendFirstChatMessage(deps, createChat, payload.text, (sessionId) =>
        sendMessageToSession(sessionId, payload, null),
      )
      return
    }
    if (!activeSessionId) {
      if (!projectPath) {
        throw new Error('Select a project before sending.')
      }
      /*
       * Awaited, and its failure propagates. Dispatching this fire-and-forget meant the caller was told
       * the send had succeeded: a review submitted as a session's first message was cleared and never
       * restored, because the promise that would have signalled the failure was dropped.
       */
      await sendFirstMessage(projectPath, payload.text, (sessionId) =>
        sendMessageToSession(sessionId, payload, null),
      )
      return
    }
    await sendMessage(withInlineVisualizationContext(activeSessionId, payload))
  }

  async function handleSendText(content: string) {
    await handleSend({ text: content, attachments: [] })
  }

  async function handleSendWaggle(payload: AgentSendPayload, config: WaggleConfig) {
    if (!activeSessionId) {
      // A new Chat has no project, which Waggle runs in (ADR 0076): refuse before creating one.
      if (!projectPath) throw new Error('Waggle needs a project. Choose one to start Waggle.')
      /*
       * Awaited, and its failure propagates - the same reason the classic path does it. Dispatched
       * fire-and-forget the caller was told the send had succeeded, so a review submitted as a waggle session's
       * first message was cleared and never restored, and the rejection surfaced as an unhandled error instead
       * of reaching the caller that was holding the work.
       */
      await sendFirstMessage(projectPath, payload.text, async (sessionId) => {
        startWaggleCollaboration(sessionId, config)
        await sendMessageToSession(sessionId, payload, config)
      })
      return
    }
    await sendWaggleMessage(withInlineVisualizationContext(activeSessionId, payload), config)
  }

  return { handleSend, handleSendText, handleSendWaggle }
}

interface UseSendMessageOptions {
  readonly activeSessionId: SessionId | null
  readonly model: SupportedModelId | undefined
  /**
   * The saved open project. A draft's first message starts in the draft's own project, or makes a
   * Chat for a New chat draft, whatever this says (`composerProjectPath`).
   */
  readonly openProjectPath: string | null
  readonly createChat?: CreateChat
  readonly createSession: (
    projectPath: string,
    worktreePlan?: SessionWorktreePlan,
    thinkingLevel?: ThinkingLevel,
    options?: { readonly activate?: boolean },
  ) => Promise<SessionId>
  /** Pi's default thinking level as last read (`defaultThinkingLevelQueryOptions`). */
  readonly defaultThinkingLevel?: ThinkingLevel
  /** Reads Pi's default from the query cache now; see `SendMessageDeps`. */
  readonly readDefaultThinkingLevel?: () => ThinkingLevel | undefined
  readonly sendMessage: (payload: AgentSendPayload) => Promise<void>
  readonly sendWaggleMessage: (payload: AgentSendPayload, config: WaggleConfig) => Promise<void>
}

/** A new Session's first message. A hook holding this `throw` in `try`/`catch` does not compile. */
async function sendFirstMessageToSession(
  model: SupportedModelId | undefined,
  sessionId: SessionId,
  payload: AgentSendPayload,
  config: WaggleConfig | null,
) {
  const executionModel = useChatStore.getState().sessionById.get(sessionId)?.executionModel ?? model
  if (!executionModel) {
    throw new FirstSendFailed(
      new Error('Created Session has no execution model.'),
      String(sessionId),
    )
  }
  // The draft's pending send moves with it, so the new Session's transcript holds this message.
  usePendingSendStore.getState().adoptDraft(sessionId)
  const optimisticUserMessage = createOptimisticUserMessage(payload)
  useOptimisticUserMessageStore.getState().add(sessionId, optimisticUserMessage)
  useBackgroundRunStore.getState().setRunRenderMessages(sessionId, [optimisticUserMessage])
  useFirstSendPendingStore.getState().mark(sessionId)
  useBackgroundRunStore.getState().setFirstSendRecovery(sessionId, {
    payload,
    waggleConfig: config,
    model: executionModel,
  })

  try {
    // The Host starts the Run with the Session's model and thinking level: let any write land.
    await settledSessionSettingWrites(sessionId)
    /*
     * The report is read, not just awaited. Main recovers every run failure into a value rather than
     * failing the Effect, so this invoke resolves whether the turn ran or was refused - an unresolvable
     * base ref, a foreign directory on the worktree path, a failed `worktree add`, an invalid model. There
     * was therefore no rejection for the caller to react to, and a review submitted as a session's first
     * message was cleared on a failure that looked exactly like success.
     */
    requestDesktopNotificationPermissionOnce()
    const report = config
      ? await api.sendWaggleMessage(sessionId, payload, executionModel, config)
      : await api.sendMessage(sessionId, payload, executionModel)
    if (report.outcome === 'delivered') {
      /*
       * Session Host reports command acceptance before its supervised Run performs worktree birth or
       * reaches Pi. Keep the exact payload until terminal reconciliation sees durable transcript history;
       * otherwise an asynchronous launch failure leaves the recovery controls with nothing to replay.
       */
      return
    }
    if (report.outcome === 'queued') {
      /*
       * Kept as a Follow-up, not run: no Run will report back, so nothing may keep waiting for one. A
       * brand-new Session has no queue for this to join, but the contract allows it.
       */
      useFirstSendPendingStore.getState().clear(sessionId)
      useBackgroundRunStore.getState().setFirstSendRecovery(sessionId, null)
      useBackgroundRunStore.getState().clearRunRenderSnapshot(sessionId)
      useOptimisticUserMessageStore.getState().remove(sessionId, optimisticUserMessage.id)
      return
    }
    /*
     * A cancellation is reported too, so work the user may still want is not discarded - but it carries its
     * outcome, because a caller must not tell the user their turn "could not start" when they stopped it.
     */
    throw new MessageNotDelivered(report.outcome, report.message, report.code)
  } catch (error) {
    endFailedFirstSend(sessionId, config, optimisticUserMessage.id, error)
    /*
     * Rethrown so the caller can react - a submitted review has to be restored, not silently lost - and
     * named with the session just created, because that is where the caller's work now belongs and it
     * cannot be inferred reliably from the panel's own state.
     */
    throw new FirstSendFailed(
      error instanceof Error ? error : new Error(String(error)),
      String(sessionId),
    )
  }
}

/** Hook wrapper — binds first-message sends to the concrete created session id. */
export function useSendMessage(options: UseSendMessageOptions) {
  const { activeSessionId, model, openProjectPath, sendMessage, sendWaggleMessage, ...rest } =
    options
  const projectPath = useComposerProjectPathFrom(openProjectPath)
  const startWaggleCollaboration = useWaggleStore((state) => state.startCollaboration)

  return createSendHandlers({
    ...rest,
    activeSessionId,
    projectPath,
    sendMessage,
    sendMessageToSession: (sessionId, payload, config) =>
      sendFirstMessageToSession(model, sessionId, payload, config),
    sendWaggleMessage,
    startWaggleCollaboration,
  })
}
