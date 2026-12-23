import type { AgentSendReport } from '@shared/types/agent'
import type { WorktreeLaunchSnapshot } from '@shared/types/background-run'
import { SessionId, WagglePresetId } from '@shared/types/brand'
import type { WagglePreset } from '@shared/types/waggle'
import { useChatStore } from '@/features/chat/state/chat-store'
import { setEditorDraft } from '@/features/composer/lib'
import { useComposerStore } from '@/features/composer/state'
import { useWaggleStore } from '@/features/waggle/state'
import { api } from '@/shared/lib/ipc'
import { ipcErrorMessage } from '@/shared/lib/ipc-error-message'
import { requestSessionHandoff } from '@/shared/lib/session-handoff'
import { useBackgroundRunStore } from '../state/background-run-store'
import { useOptimisticUserMessageStore } from '../state/optimistic-user-message-store'

function recoveryFor(sessionId: SessionId) {
  return useBackgroundRunStore.getState().firstSendRecoveryBySessionId.get(sessionId) ?? null
}

function presetFromRecovery(recovery: NonNullable<ReturnType<typeof recoveryFor>>) {
  const invocation = recovery.payload.waggle
  if (!invocation) return null
  return {
    id: WagglePresetId(invocation.presetId),
    name: invocation.presetName,
    description: '',
    config: invocation.config,
    isBuiltIn: false,
    createdAt: 0,
    updatedAt: 0,
  } satisfies WagglePreset
}

function restoreFailedLaunch(
  sessionId: SessionId,
  previousLaunch: WorktreeLaunchSnapshot | null,
  errorMessage: string,
) {
  const now = Date.now()
  useBackgroundRunStore.getState().setWorktreeLaunch(sessionId, {
    status: 'failed',
    stage: previousLaunch?.stage ?? 'preparing-workspace',
    startedAt: previousLaunch?.startedAt ?? now,
    updatedAt: now,
    details: previousLaunch?.details ?? [],
    ...(previousLaunch === null ? {} : retainedLaunchContext(previousLaunch)),
    errorMessage,
  })
}

/** The parts of a failed launch's last snapshot that stay on screen after the failure. */
function retainedLaunchContext(launch: WorktreeLaunchSnapshot) {
  return {
    ...(launch.environment === undefined ? {} : { environment: launch.environment }),
    ...(launch.steps === undefined ? {} : { steps: launch.steps }),
    ...(launch.progressPercentage === undefined
      ? {}
      : { progressPercentage: launch.progressPercentage }),
    ...(launch.worktreePath === undefined ? {} : { worktreePath: launch.worktreePath }),
    ...(launch.branch === undefined ? {} : { branch: launch.branch }),
    ...(launch.baseRef === undefined ? {} : { baseRef: launch.baseRef }),
  }
}

/**
 * Retry on a launch the Host made, which the window holds no prompt for: a Parallel Waggle Attempt
 * (ADR 0100). The Host holds the Attempt's prompt, so it sends it again; any other Session has
 * nothing to send. The Host's refusal reaches the card as the sentence under it.
 */
async function retryHostLaunchedSend(sessionId: SessionId) {
  const previousLaunch = useBackgroundRunStore.getState().getWorktreeLaunch(sessionId)
  const outcome = await api.retryParallelWaggleAttempt({ sessionId })
  if (outcome.status === 'refused') {
    // Not an Attempt of a group is no failure to show: there was never anything to send.
    if (outcome.code === 'member-not-found') return
    throw new Error(outcome.message)
  }
  // The Host's new Run reports its own launch; the stopped card goes unless that already did.
  if (useBackgroundRunStore.getState().getWorktreeLaunch(sessionId) === previousLaunch) {
    useBackgroundRunStore.getState().setWorktreeLaunch(sessionId, null)
  }
}

export async function retryFirstSend(sessionIdValue: string, workLocally = false) {
  const sessionId = SessionId(sessionIdValue)
  const recovery = recoveryFor(sessionId)
  if (!recovery) {
    if (!workLocally) await retryHostLaunchedSend(sessionId)
    return
  }
  if (!recovery.model) {
    throw new Error('Select a model before retrying.')
  }
  const previousLaunch = useBackgroundRunStore.getState().getWorktreeLaunch(sessionId)

  if (workLocally) {
    await api.cancelAgent(sessionId)
    const refusal = await requestSessionHandoff(sessionId, { mode: 'local' })
    if (refusal !== null) {
      throw new Error(`Could not move this Session to the current checkout: ${refusal}`)
    }
  }

  if (recovery.waggleConfig) {
    useWaggleStore.getState().startCollaboration(sessionId, recovery.waggleConfig)
  }
  let report: AgentSendReport
  try {
    report = recovery.waggleConfig
      ? await api.sendWaggleMessage(
          sessionId,
          recovery.payload,
          recovery.model,
          recovery.waggleConfig,
        )
      : await api.sendMessage(sessionId, recovery.payload, recovery.model)
  } catch (error) {
    if (recovery.waggleConfig) useWaggleStore.getState().stopCollaboration(sessionId)
    // The Host's reason, without Electron's "Error invoking remote method" words before it.
    restoreFailedLaunch(sessionId, previousLaunch, ipcErrorMessage(error))
    throw error
  }

  if (report.outcome === 'delivered') {
    if (useBackgroundRunStore.getState().getWorktreeLaunch(sessionId) === previousLaunch) {
      useBackgroundRunStore.getState().setWorktreeLaunch(sessionId, null)
    }
    // Session Host accepted the retry, but worktree birth and Pi execution are still asynchronous.
    // Terminal transcript reconciliation owns removal of the retained payload.
    return
  }
  if (recovery.waggleConfig) useWaggleStore.getState().stopCollaboration(sessionId)
  restoreFailedLaunch(
    sessionId,
    previousLaunch,
    report.outcome === 'queued'
      ? 'The message was queued as a Follow-up instead of starting. Resume the queue to send it.'
      : 'The first message was not delivered. Try again or work locally.',
  )
}

export async function cancelFirstSend(sessionIdValue: string) {
  const sessionId = SessionId(sessionIdValue)
  const recovery = recoveryFor(sessionId)
  const targetDraftContextKey = useComposerStore.getState().activeDraftContextKey
  await api.cancelAgent(sessionId)
  if (recovery) {
    const composer = useComposerStore.getState()
    const preset = presetFromRecovery(recovery)
    const recoveredDraft = {
      input: recovery.payload.text,
      attachments: recovery.payload.attachments,
      wagglePreset: preset,
    }
    const originStillActive =
      useChatStore.getState().activeSessionId === sessionId &&
      composer.activeDraftContextKey === targetDraftContextKey
    if (originStillActive) {
      composer.setInput(recoveredDraft.input)
      composer.replaceAttachments(recoveredDraft.attachments)
      composer.setSelectedWagglePreset(recoveredDraft.wagglePreset)
      if (composer.lexicalEditor) {
        setEditorDraft(composer.lexicalEditor, recoveredDraft.input)
      }
    }
    if (!originStillActive && targetDraftContextKey) {
      composer.saveScopedDraft(targetDraftContextKey, recoveredDraft)
    }
  }
  useOptimisticUserMessageStore.getState().clear(sessionId)
  useBackgroundRunStore.getState().clearRunRenderSnapshot(sessionId)
  useBackgroundRunStore.getState().setWorktreeLaunch(sessionId, null)
  useBackgroundRunStore.getState().setFirstSendRecovery(sessionId, null)
  useWaggleStore.getState().stopCollaboration(sessionId)
}
