import type { SessionId } from '@shared/types/brand'
import type { SupportedModelId } from '@shared/types/llm'
import type { SessionInterruptedRun, SessionWorkspace } from '@shared/types/session'
import { type HostLostRun, hostLostRunShown } from '@/features/sessions/lib'
import { useHostLostRunStore, useSessionStore } from '@/features/sessions/state'
import type { ShownInterruptedRun } from '../lib/types-chat-row'

/**
 * Whether this window was open when the Session Host died under the Run `recorded` notes: it lost
 * the Run with its Host, or watched the Session run, before the Host recorded the interruption.
 */
function openWhenHostStopped(
  recorded: SessionInterruptedRun,
  lost: HostLostRun | undefined,
  watchedSince: number | undefined,
) {
  return recorded.interruptedAt >= Math.min(lost?.lostAt ?? Infinity, watchedSince ?? Infinity)
}

/**
 * The interrupted Run the Session's transcript shows on its active branch: the Host's record, or
 * the window's own record of a Run it settled because the Session Host exited, while the Host has
 * no newer record of it. The Host that starts next records that Run as interrupted by Host loss,
 * and its record shows instead. The Host's records carry no cause, so the window says the Session
 * Host stopped when it was open across that: it lost the Run with its Host before the record, or
 * it watched the Session run before it (`watchedSince`), as when it noticed only once the next
 * Host was up. A record from before the window watched keeps the wording for the app closing.
 */
export function useShownInterruptedRun(
  sessionId: SessionId | null,
  workspace: SessionWorkspace | null,
  model: SupportedModelId | undefined,
) {
  const lost = useHostLostRunStore((state) => (sessionId ? state.runs.get(sessionId) : undefined))
  const watchedSince = useHostLostRunStore((state) =>
    sessionId ? state.watchedSince.get(sessionId) : undefined,
  )
  const latestRun = useSessionStore((state) =>
    sessionId
      ? state.sessions.find((session) => String(session.id) === String(sessionId))?.latestRun
      : undefined,
  )
  const shown = workspace?.tree.session.id === sessionId ? workspace : null
  const recorded = shown?.tree.branches.find(
    (branch) => branch.id === shown.activeBranchId,
  )?.interruptedRun
  if (recorded && openWhenHostStopped(recorded, lost, watchedSince)) {
    const recordedLoss: ShownInterruptedRun = { ...recorded, hostStopped: true }
    return recordedLoss
  }
  if (!sessionId || !shown?.activeBranchId || !model || !hostLostRunShown(lost, latestRun)) {
    return recorded
  }
  const run: ShownInterruptedRun = {
    runId: lost.runId ?? `host-lost:${String(sessionId)}`,
    sessionId,
    branchId: shown.activeBranchId,
    runMode: 'classic',
    model,
    interruptedAt: lost.lostAt,
    hostStopped: true,
    windowRecord: true,
  }
  return run
}

/**
 * Whether the active branch's last turn is a Run its Session Host lost after its interrupted card
 * was dismissed: dismissing the card clears the Host's record, not the Run's status
 * (`interrupted-by-host-loss`), and the turn still reads "Interrupted". The record named the
 * Run's branch, and the window keeps it from the Dismiss (`dismissedBranches`), so another branch
 * of the Session is not counted. Neither is a Run the person stopped, nor one dismissed in another
 * window, whose branch this window cannot know.
 */
export function useLatestRunLostWithHost(
  sessionId: SessionId | null,
  workspace: SessionWorkspace | null,
) {
  const lost = useSessionStore(
    (state) =>
      sessionId !== null &&
      state.sessions.find((session) => String(session.id) === String(sessionId))?.latestRun
        ?.status === 'interrupted-by-host-loss',
  )
  const dismissedBranch = useHostLostRunStore((state) =>
    sessionId ? state.dismissedBranches.get(sessionId) : undefined,
  )
  const shown = workspace?.tree.session.id === sessionId ? workspace : null
  return lost && dismissedBranch !== undefined && dismissedBranch === shown?.activeBranchId
}
