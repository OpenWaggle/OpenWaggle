import type { SessionSummary } from '@shared/types/session'
import { useAutoArchiveMergedSessions } from '../hooks/useAutoArchiveMergedSessions'
import type { SidebarRowState } from '../lib/sidebar-row-state'
import type { QueenWorkerAttention } from '../lib/worker-attention'

/**
 * Deferred wrapper around `useAutoArchiveMergedSessions` so merged-cleanup logic only enters the
 * bundle when opt-in auto-archive is enabled and change request rows are present.
 */
export function SidebarAutoArchiveMergedRunner(props: {
  readonly listedSessions: readonly SessionSummary[]
  readonly stateOf: (session: SessionSummary) => SidebarRowState
  readonly workerAttentionOf: (queenId: string) => QueenWorkerAttention
  readonly activeSessionId: string | null
  readonly activeHiveRootId?: string | null
}) {
  useAutoArchiveMergedSessions(props)
  return null
}
