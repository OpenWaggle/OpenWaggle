import type { AgentSendPayload } from '@shared/types/agent'
import type { SessionId, SupportedModelId } from '@shared/types/brand'
import type { UIMessage } from '@shared/types/chat-ui'
import type { ExtensionInvokeScope } from '@shared/types/extension-broker'
import type { ExtensionContributionRegistryView } from '@shared/types/extensions'
import type { WaggleCollaborationStatus, WaggleConfig } from '@shared/types/waggle'
import { useBackgroundRunStore } from '@/features/chat/state/background-run-store'
import { useBranchSummaryStore } from '@/features/chat/state/branch-summary-store'
import {
  type ExtensionSlashCommand,
  extensionSlashCommandPayload,
  parseCompactCommand,
  parseExtensionSlashCommand,
  parseSessionCopyCommand,
} from '@/features/composer/commands'
import { discardPreparedAttachments } from '@/features/composer/state'
import { invokeBoundExtension } from '@/features/extensions'
import { recordPromptSent } from '@/features/github-star-prompt'
import { api } from '@/shared/lib/ipc'
import { ipcErrorMessage } from '@/shared/lib/ipc-error-message'
import { createRendererLogger } from '@/shared/lib/logger'
import { MessageNotDelivered, wasMessageDelivered } from '../lib/message-delivery'
import { pendingSendAfter } from '../lib/optimistic-user-message'
import type { PendingSend } from '../model'
import type { useBranchSummaryWorkflow } from './useBranchSummaryWorkflow'
import type { useSessionCopyWorkflow } from './useSessionCopyWorkflow'

const logger = createRendererLogger('chat-send-workflow')

export interface ChatSendWorkflowParams {
  readonly activeSessionId: SessionId | null
  readonly branchSummary: ReturnType<typeof useBranchSummaryWorkflow>
  readonly clearDraftBranchForSession: (sessionId: SessionId) => void
  readonly draftBranch: Parameters<
    ReturnType<typeof useBranchSummaryWorkflow>['materializeDraftBranchForSend']
  >[0]
  readonly extensionContributions: ExtensionContributionRegistryView | null
  /** Captures the routed node at send time; the result moves the view to the branch head. */
  readonly trackRoutedNode: (sessionId: SessionId) => () => void
  readonly handleSend: (payload: AgentSendPayload) => Promise<void>
  readonly handleSendWaggle: (payload: AgentSendPayload, config: WaggleConfig) => Promise<void>
  readonly model: SupportedModelId | undefined
  readonly messages: readonly UIMessage[]
  readonly phase: { readonly reset: () => void }
  readonly projectPath: string | null
  readonly refreshSession: (sessionId: SessionId) => Promise<void>
  readonly refreshSessionWorkspace: (sessionId: SessionId) => Promise<void>
  readonly sessionCopy: ReturnType<typeof useSessionCopyWorkflow>
  readonly beginPendingSend: (send: PendingSend) => void
  readonly clearPendingSend: (send: PendingSend) => void
  readonly showToast: (message: string) => void
  readonly startWaggleCollaboration: (sessionId: SessionId, config: WaggleConfig) => void
  readonly stop: () => void
  readonly stopWaggleCollaboration: (sessionId?: SessionId) => void
  readonly waggleStatus: WaggleCollaborationStatus
}

async function compactSession(params: ChatSendWorkflowParams, customInstructions?: string) {
  if (!params.activeSessionId) {
    params.showToast('Nothing to compact yet.')
    return
  }
  if (!params.model) {
    params.showToast('Select a model before compacting.')
    return
  }

  try {
    useBackgroundRunStore.getState().setRunRenderMessages(params.activeSessionId, params.messages)
    const outcome = await api.compactSession(
      params.activeSessionId,
      params.model,
      customInstructions,
    )
    if (outcome.status !== 'compacted') {
      params.showToast(outcome.message)
      return
    }
    await Promise.all([
      params.refreshSession(params.activeSessionId),
      params.refreshSessionWorkspace(params.activeSessionId),
    ])
  } catch (error) {
    params.showToast(ipcErrorMessage(error))
  }
}

function extensionSlashCommandScope(params: ChatSendWorkflowParams) {
  if (!params.projectPath) {
    return null
  }

  if (!params.activeSessionId) {
    return {
      kind: 'project',
      projectPath: params.projectPath,
    } satisfies ExtensionInvokeScope
  }

  return {
    kind: 'session',
    projectPath: params.projectPath,
    sessionId: params.activeSessionId,
  } satisfies ExtensionInvokeScope
}

async function invokeExtensionSlashCommand(
  params: ChatSendWorkflowParams,
  command: ExtensionSlashCommand,
) {
  const { entry } = command
  if (!entry.capability || !entry.method) {
    return
  }

  const scope = extensionSlashCommandScope(params)
  if (!scope) {
    // A Session with no project is a Chat (ADR 0076), which no project can be chosen for.
    params.showToast(
      params.activeSessionId
        ? 'Extension slash commands run only in a project.'
        : 'Select a project before running extension slash commands.',
    )
    return
  }

  try {
    const result = await invokeBoundExtension(entry, {
      extensionId: entry.extensionId,
      contributionId: entry.contributionId,
      capability: entry.capability,
      method: entry.method,
      scope,
      payload: extensionSlashCommandPayload(command),
    })

    if (!result.ok) {
      logger.warn('Extension slash command rejected', {
        extensionId: entry.extensionId,
        contributionId: entry.contributionId,
        code: result.error.code,
      })
      params.showToast(result.error.message)
      return
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    logger.warn('Extension slash command failed', {
      extensionId: entry.extensionId,
      contributionId: entry.contributionId,
      error: message,
    })
    params.showToast(message)
  }
}

async function handleSendCommand(params: ChatSendWorkflowParams, text: string) {
  const branchSummaryPrompt = useBranchSummaryStore.getState().prompt
  if (branchSummaryPrompt?.mode === 'custom') {
    await params.branchSummary.materializeBranchSummary(text)
    return true
  }

  const compactCommand = parseCompactCommand(text)
  if (compactCommand) {
    await compactSession(params, compactCommand.customInstructions)
    return true
  }

  const sessionCopyCommand = parseSessionCopyCommand(text)
  if (sessionCopyCommand?.type === 'fork') {
    params.sessionCopy.openForkSelector()
    return true
  }
  if (sessionCopyCommand?.type === 'clone') {
    await params.sessionCopy.cloneCurrentSessionToNewSession()
    return true
  }

  const extensionSlashCommand = parseExtensionSlashCommand(text, params.extensionContributions)
  if (extensionSlashCommand) {
    await invokeExtensionSlashCommand(params, extensionSlashCommand)
    return true
  }

  return false
}

async function sendThroughActiveMode(params: ChatSendWorkflowParams, payload: AgentSendPayload) {
  const waggleConfig = payload.waggle?.config ?? null
  if (waggleConfig) {
    if (params.activeSessionId) {
      params.startWaggleCollaboration(params.activeSessionId, waggleConfig)
    }
    await params.handleSendWaggle(payload, waggleConfig)
    return
  }
  await params.handleSend(payload)
}

export function useChatSendWorkflow(params: ChatSendWorkflowParams) {
  return {
    sendWithWaggle: async (payload: AgentSendPayload) => {
      const composerRetainsDraft = useBranchSummaryStore.getState().prompt?.mode === 'custom'
      if (await handleSendCommand(params, payload.text)) {
        if (!composerRetainsDraft) discardPreparedAttachments(payload.attachments)
        return
      }
      const followBranchHead = params.activeSessionId
        ? params.trackRoutedNode(params.activeSessionId)
        : () => undefined
      const draftBranchReady = await params.branchSummary.materializeDraftBranchForSend(
        params.draftBranch,
      )
      if (!draftBranchReady) {
        throw new MessageNotDelivered('refused', 'Branch source is unavailable.')
      }

      // Cleared when the transcript holds the sent row, or below when the send throws. A send path
      // that returns without a row and without throwing would leave it pending in this Session.
      const pendingSend = pendingSendAfter(params.messages)
      params.beginPendingSend(pendingSend)
      params.phase.reset()
      try {
        await sendThroughActiveMode(params, payload)
        void recordPromptSent()
        if (params.activeSessionId) params.clearDraftBranchForSession(params.activeSessionId)
        followBranchHead()
      } catch (error) {
        // A Run that failed after delivery still saved the message on the branch, so the draft
        // is spent: kept, the next send would branch from the retry source again.
        if (wasMessageDelivered(error)) {
          if (params.activeSessionId) params.clearDraftBranchForSession(params.activeSessionId)
          followBranchHead()
        }
        params.clearPendingSend(pendingSend)
        if (payload.waggle?.config && params.activeSessionId) {
          params.stopWaggleCollaboration(params.activeSessionId)
        }
        throw error
      }
    },
    /**
     * A failed turn's Retry sends its text again as a plain message, with none of the composer's
     * commands or draft branch. It is held near the top like a composer send (ADR 0036): without
     * it, the transcript kept the reader's place at the error row the Retry press landed in.
     */
    retryText: async (content: string) => {
      const pendingSend = pendingSendAfter(params.messages)
      params.beginPendingSend(pendingSend)
      try {
        await params.handleSend({ text: content, attachments: [] })
      } catch (error) {
        params.clearPendingSend(pendingSend)
        throw error
      }
    },
    cancelRun: () => {
      if (params.activeSessionId && params.waggleStatus !== 'idle') {
        api.cancelWaggle(params.activeSessionId)
        params.stopWaggleCollaboration()
      }
      params.stop()
    },
    stopCollaboration: () => {
      if (params.activeSessionId) api.cancelWaggle(params.activeSessionId)
      params.stopWaggleCollaboration()
    },
  }
}
