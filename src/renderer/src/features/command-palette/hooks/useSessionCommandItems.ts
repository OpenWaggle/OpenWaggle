import type { SessionSummary } from '@shared/types/session'
import { useRunningTerminalCounts } from '@/features/terminal'
import {
  createLinkedRequestSessionItems,
  createRecentSessionItems,
} from '../lib/recent-session-items'
import type { CommandPaletteItem } from '../model'
import { useHostFoundRequestSessions } from './useHostFoundRequestSessions'

type SessionCommandActions = Parameters<typeof createRecentSessionItems>[1]

/**
 * The palette's Sessions: the most recent ones, and those its query finds by a linked change
 * request (#702), loaded or found by the Host's Session search (`useHostFoundRequestSessions`).
 * The second takes the items already listed, whose Sessions it leaves out.
 */
export function useSessionCommandItems(
  sessions: readonly SessionSummary[],
  actions: SessionCommandActions,
  query: string,
) {
  const runningTerminalCounts = useRunningTerminalCounts()
  const found = useHostFoundRequestSessions(sessions, query)
  return {
    recent: createRecentSessionItems(sessions, actions, runningTerminalCounts),
    linkedRequests: (listed: readonly CommandPaletteItem[]) =>
      createLinkedRequestSessionItems({
        sessions: found.sessions,
        actions,
        runningTerminalCounts,
        query,
        requestsOf: found.requestsOf,
        listed: new Set(listed.map((item) => item.id)),
      }),
  }
}
