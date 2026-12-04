import { isChatSession } from '@shared/domain/chat-session'
import type { SessionSummary } from '@shared/types/session'
import { Command } from 'lucide-react'
import { projectName } from '@/shared/lib/format'
import type { CoreCommandActions } from './global-command-core-items'

const RECENT_SESSION_LIMIT = 12

type RecentSessionActions = Pick<
  CoreCommandActions,
  'finish' | 'routeToSession' | 'prefetchSession'
>

/** The most recently updated Sessions, each opened by choosing it and read ahead by resting on it. */
export function createRecentSessionItems(
  sessions: readonly SessionSummary[],
  actions: RecentSessionActions,
  runningTerminalCounts: ReadonlyMap<string, number> = new Map(),
) {
  return [...sessions]
    .sort((left, right) => right.updatedAt - left.updatedAt)
    .slice(0, RECENT_SESSION_LIMIT)
    .map((session) => {
      const runningTerminalCount = runningTerminalCounts.get(String(session.id)) ?? 0
      return {
        id: `session:${String(session.id)}`,
        label: session.title || 'Untitled session',
        // A Chat has no project (ADR 0076); "No project" would read as a Session missing one.
        description: isChatSession(session) ? 'Chat' : projectName(session.projectPath),
        icon: <Command className="size-3.5" />,
        section: 'Recent sessions',
        ...(runningTerminalCount > 0
          ? {
              trailingBadge:
                runningTerminalCount === 1
                  ? '1 terminal running'
                  : `${String(runningTerminalCount)} terminals running`,
            }
          : {}),
        action: () => actions.finish(() => actions.routeToSession(String(session.id))),
        onIntent: () => actions.prefetchSession(String(session.id), session.projectPath),
      }
    })
}
