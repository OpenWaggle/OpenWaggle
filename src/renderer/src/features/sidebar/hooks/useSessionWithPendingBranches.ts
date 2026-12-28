import type { SessionSummary } from '@shared/types/session'
import { useSessionBranchChangesStore, withPendingBranchChanges } from '@/features/sessions/state'

/** A row's Session with its branches as the person left them, so its count agrees with the rows. */
export function useSessionWithPendingBranches(session: SessionSummary) {
  const changes = useSessionBranchChangesStore()
  const branches = session.branches ?? []
  const shown = withPendingBranchChanges(session.id, branches, changes)
  return shown === branches ? session : { ...session, branches: shown }
}

/** How many of a Session's branches its row counts: those not archived, or being archived. */
export function useShownBranchCount(session: SessionSummary) {
  const { branches } = useSessionWithPendingBranches(session)
  return (branches ?? []).filter((branch) => branch.archived !== true).length
}
