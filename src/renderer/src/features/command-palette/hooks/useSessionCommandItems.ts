import type { SessionSummary } from '@shared/types/session'
import { useSidebarChangeRequestStore } from '@/features/sidebar/state'
import { useRunningTerminalCounts } from '@/features/terminal'
import {
  createLinkedRequestSessionItems,
  createRecentSessionItems,
} from '../lib/recent-session-items'
import type { CommandPaletteItem } from '../model'

type SessionCommandActions = Parameters<typeof createRecentSessionItems>[1]

/**
 * The palette's Sessions: the most recent ones, and those its query finds by a linked change
 * request (#702). The second reads the sidebar's read of linked requests, which Sidebar search
 * matches too, and takes the items already listed, whose Sessions it leaves out.
 */
export function useSessionCommandItems(
  sessions: readonly SessionSummary[],
  actions: SessionCommandActions,
  query: string,
) {
  const runningTerminalCounts = useRunningTerminalCounts()
  const requestRows = useSidebarChangeRequestStore((state) => state.rows)
  return {
    recent: createRecentSessionItems(sessions, actions, runningTerminalCounts),
    linkedRequests: (listed: readonly CommandPaletteItem[]) =>
      createLinkedRequestSessionItems({
        sessions,
        actions,
        runningTerminalCounts,
        query,
        requestsOf: (id) => requestRows.get(id)?.requests ?? [],
        listed: new Set(listed.map((item) => item.id)),
      }),
  }
}
