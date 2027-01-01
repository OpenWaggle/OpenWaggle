import type { AgentSendPayload } from '@shared/types/agent'
import type { SessionId } from '@shared/types/brand'
import type { SessionDetail } from '@shared/types/session'
import {
  pendingWorktreePlanWrite,
  stashDraftWorktreePlan,
  useSessionContextRow,
  worktreePlanKey,
} from '@/features/git'
import {
  findProjectClone,
  isBackgroundCloneRunning,
  useProjectCloneStore,
} from '@/features/repository-clone/state'
import { usePreferencesStore } from '@/features/settings/state'
import { useChatStore } from '../state/chat-store'
import { useComposerProjectPathFrom } from '../state/composer-project-path'
import { isDraftFirstSendLocked } from '../state/draft-first-send-lock'
import { withInlineVisualizationContext } from '../state/inline-visualization-state'

interface UseComposerSendGateInput {
  readonly activeSessionId: SessionId | null
  readonly session: SessionDetail | null
  readonly isFirstMessage: boolean
  readonly onSend: (payload: AgentSendPayload) => Promise<void>
  readonly onToast: (message: string) => void
}

/**
 * Wires the composer context strip (WS1b) and gates send: a worktree-mode first
 * send is blocked (with a toast) until a Worktree base ref is resolvable. A Chat has
 * no checkout (ADR 0076), so nothing is planned or blocked for one; what is open says
 * whether it is a Chat, not the saved project the chat route clears in the background.
 */
export function useComposerSendGate(input: UseComposerSendGateInput) {
  const savedProjectPath = usePreferencesStore((s) => s.settings.projectPath)
  const projectPath = useComposerProjectPathFrom(savedProjectPath)
  const draftProjectPath = useChatStore((s) =>
    s.activeSessionId === null ? (s.draftSession?.projectPath ?? null) : null,
  )
  const recentProjects = usePreferencesStore((s) => s.settings.recentProjects)
  const foundProjectClone = useProjectCloneStore((state) =>
    findProjectClone(state.clones, draftProjectPath ?? projectPath),
  )
  // A clone that ended without finishing says nothing of a folder that is a project anyway.
  const activeProjectClone =
    foundProjectClone !== null &&
    !isBackgroundCloneRunning(foundProjectClone.phase) &&
    recentProjects.includes(foundProjectClone.destinationPath)
      ? null
      : foundProjectClone
  const cloneSendBlockedReason =
    activeProjectClone === null || activeProjectClone.phase === 'done'
      ? null
      : isBackgroundCloneRunning(activeProjectClone.phase)
        ? 'Waiting for repository clone to finish…'
        : activeProjectClone.phase === 'cancelled'
          ? 'Repository clone was cancelled. Try again or choose another project.'
          : 'Repository clone failed. Try again or choose another project.'
  const defaultWorkspaceKind = usePreferencesStore((s) => s.settings.defaultWorkspaceKind)
  const defaultStartFromOrigin = usePreferencesStore((s) => s.settings.newWorktreesStartFromOrigin)
  const strip = useSessionContextRow({
    sessionId: input.activeSessionId,
    projectPath,
    isFirstMessage: input.isFirstMessage,
    session: input.session,
    defaultWorkspaceKind,
    defaultStartFromOrigin,
  })
  // Both blocking outcomes stop a send. 'worktree-missing' additionally offers recover-or-switch
  // actions in the context row, so the user is not stuck.
  const worktreeSendBlockedReason =
    projectPath !== null &&
    (strip.sendPlan.kind === 'blocked' || strip.sendPlan.kind === 'worktree-missing')
      ? strip.sendPlan.reason
      : null
  const sendBlockedReason = cloneSendBlockedReason ?? worktreeSendBlockedReason
  const sendWithPlan = (payload: AgentSendPayload, startInBackground: boolean) => {
    if (sendBlockedReason !== null) {
      input.onToast(sendBlockedReason)
      return false
    }
    if (
      input.activeSessionId === null &&
      (useChatStore.getState().draftSession?.isMaterializing || isDraftFirstSendLocked(projectPath))
    ) {
      return false
    }
    // Persist the resolved plan onto the draft key so the lazily-created session
    // (created inside onSend) is born with the user's pre-send choice.
    if (input.activeSessionId === null && projectPath) {
      stashDraftWorktreePlan(projectPath, {
        workspaceKind: strip.workspaceKind,
        baseRef: strip.baseRef,
        startFromOrigin: strip.startFromOrigin,
        customBranch: strip.customBranch ?? null,
        existingWorkspaceId: strip.existingWorkspaceId ?? null,
        existingWorktreePath: strip.existingWorktreePath ?? null,
        carryUncommittedChanges: strip.carryUncommittedChanges,
        startInBackground,
      })
    }
    const send = () =>
      input.onSend(
        input.activeSessionId
          ? withInlineVisualizationContext(input.activeSessionId, payload)
          : payload,
      )
    /*
     * A pick on an existing Session only reaches the Host through a Session Control handoff, and
     * birth reads the base ref the Host recorded. Sending before that write lands forked the first
     * worktree from the previous ref, so the chosen branch looked ignored.
     *
     * The send stays synchronous when no pick is in flight: callers dispatch from the submit
     * handler, and a wait that always deferred by a tick broke them.
     */
    const pendingPick = pendingWorktreePlanWrite(
      worktreePlanKey({
        sessionId: input.activeSessionId,
        projectPath,
        isFirstMessage: input.isFirstMessage,
      }),
    )
    return pendingPick ? pendingPick.then(send) : send()
  }
  const guardedSend = (payload: AgentSendPayload) => sendWithPlan(payload, false)
  const guardedSendInBackground =
    input.activeSessionId === null && projectPath !== null
      ? (payload: AgentSendPayload) => sendWithPlan(payload, true)
      : undefined
  return { strip, guardedSend, guardedSendInBackground, sendBlockedReason }
}
