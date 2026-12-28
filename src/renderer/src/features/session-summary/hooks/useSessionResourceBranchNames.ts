import {
  useSessionBranchChangesStore,
  useSessionStore,
  withPendingBranchChanges,
} from '@/features/sessions/state'
import {
  buildSessionResourceBranchNames,
  type SessionResourceBranchNames,
} from '../model/session-resource-browser'

const EMPTY_BRANCH_NAMES: SessionResourceBranchNames = new Map()

export function useSessionResourceBranchNames(sessionId: string | null) {
  const activeSessionTree = useSessionStore((state) => state.activeSessionTree)
  // A rename the Host has not settled names the branch from the click.
  const branchChanges = useSessionBranchChangesStore()
  if (!sessionId || !activeSessionTree || String(activeSessionTree.session.id) !== sessionId) {
    return EMPTY_BRANCH_NAMES
  }
  return buildSessionResourceBranchNames(
    withPendingBranchChanges(
      activeSessionTree.session.id,
      activeSessionTree.branches,
      branchChanges,
    ),
  )
}
