import type { SessionId } from '@shared/types/brand'
import type { SupportedModelId } from '@shared/types/llm'
import type { SessionWorkspace } from '@shared/types/session'
import { hostLostRunShown } from '@/features/sessions/lib'
import { useHostLostRunStore, useSessionStore } from '@/features/sessions/state'
import type { ShownInterruptedRun } from '../lib/types-chat-row'

/**
 * The interrupted Run the Session's transcript shows on its active branch: the Host's record, or
 * the window's own record of a Run it settled because the Session Host exited, while the Host has
 * no newer record of it. The Host that starts next records that Run as interrupted by Host loss,
 * and its record shows instead, still worded for the Session Host stopping: this window was open
 * when it stopped. The Host's records carry no cause, so a record this window did not see happen
 * keeps the wording for the app closing.
 */
export function useShownInterruptedRun(
  sessionId: SessionId | null,
  workspace: SessionWorkspace | null,
  model: SupportedModelId | undefined,
) {
  const lost = useHostLostRunStore((state) => (sessionId ? state.runs.get(sessionId) : undefined))
  const latestRun = useSessionStore((state) =>
    sessionId
      ? state.sessions.find((session) => String(session.id) === String(sessionId))?.latestRun
      : undefined,
  )
  const shown = workspace?.tree.session.id === sessionId ? workspace : null
  const recorded = shown?.tree.branches.find(
    (branch) => branch.id === shown.activeBranchId,
  )?.interruptedRun
  if (lost && recorded && recorded.interruptedAt >= lost.lostAt) {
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
